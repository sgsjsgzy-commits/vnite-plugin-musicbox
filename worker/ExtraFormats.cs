using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using NAudio.Wave;

namespace MusicBoxWorker;

internal static class EnsembleOggArc
{
    public const string Format = "ENSEMBLE_OGG";

    // An unrecognized layout must fall through to the general ARC reader.
    public static List<ExtraEntry>? TryRead(string path)
    {
        using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        const int start = 0x10, stride = 21;
        if (file.Length < start + stride) return null;
        Span<byte> header = stackalloc byte[start];
        file.ReadExactly(header);
        if (!header[..8].SequenceEqual("\x01\0\0\0OGG\0"u8)) return null;

        Span<byte> row = stackalloc byte[stride];
        file.ReadExactly(row);
        long dataStart = BinaryPrimitives.ReadUInt32LittleEndian(row[17..]);
        long indexSize = dataStart - start;
        if (indexSize < stride || indexSize % stride != 0 || indexSize / stride > 65535 || dataStart >= file.Length)
            return null;

        var entries = new List<ExtraEntry>();
        for (long pos = start; pos < dataStart; pos += stride)
        {
            file.Position = pos;
            file.ReadExactly(row);
            var nameBytes = row[..13];
            int end = nameBytes.IndexOf((byte)0);
            if (end >= 0) nameBytes = nameBytes[..end];
            if (nameBytes.IsEmpty) return null;
            foreach (byte b in nameBytes)
                if (b < 32 || b > 126 || b == '/' || b == '\\') return null;
            string name = Encoding.ASCII.GetString(nameBytes).Trim();
            if (name.Length == 0) return null;
            if (!name.EndsWith(".ogg", StringComparison.OrdinalIgnoreCase)) name += ".ogg";
            long size = BinaryPrimitives.ReadUInt32LittleEndian(row[13..]);
            long offset = BinaryPrimitives.ReadUInt32LittleEndian(row[17..]);
            if (size < 4 || offset < dataStart || offset + size > file.Length) return null;
            file.Position = offset;
            file.ReadExactly(header[..4]);
            if (!header[..4].SequenceEqual("OggS"u8)) return null;
            entries.Add(new ExtraEntry(name, offset, size, Format));
        }
        return entries;
    }
}

public sealed record ExtraEntry(
    string EntryPath,
    long Offset,
    long Size,
    string Container,
    byte[]? Key = null,
    int AuxInt = 0
);

/// <summary>
/// Artemis Engine (.pfs: pf8 / pf6 / pf2) reader with SHA-1 XOR stream decryption.
/// </summary>
public static class PfsReader
{
    public static List<ExtraEntry> ReadEntries(string archivePath, out byte[]? sha1Key)
    {
        sha1Key = null;
        var entries = new List<ExtraEntry>();
        using var fs = new FileStream(archivePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        if (fs.Length < 12) return entries;
        Span<byte> hdr = stackalloc byte[7];
        fs.ReadExactly(hdr);
        string magic = Encoding.ASCII.GetString(hdr[..3]);
        if (magic != "pf8" && magic != "pf6" && magic != "pf2") return entries;

        int indexSize = BinaryPrimitives.ReadInt32LittleEndian(hdr[3..7]);
        if (indexSize <= 4 || indexSize > 64 * 1024 * 1024 || 7 + indexSize > fs.Length) return entries;

        byte[] indexData = new byte[indexSize];
        fs.ReadExactly(indexData);

        if (magic == "pf8")
            sha1Key = SHA1.HashData(indexData);

        int count = BinaryPrimitives.ReadInt32LittleEndian(indexData.AsSpan(0, 4));
        int pos = 4;
        for (int i = 0; i < count && pos + 4 <= indexData.Length; i++)
        {
            int nameLen = BinaryPrimitives.ReadInt32LittleEndian(indexData.AsSpan(pos, 4));
            pos += 4;
            if (nameLen <= 0 || nameLen > 4096 || pos + nameLen + 12 > indexData.Length) break;
            string name = Encoding.UTF8.GetString(indexData, pos, nameLen);
            pos += nameLen;
            pos += 4; // reserved 0
            uint offset = BinaryPrimitives.ReadUInt32LittleEndian(indexData.AsSpan(pos, 4));
            uint size = BinaryPrimitives.ReadUInt32LittleEndian(indexData.AsSpan(pos + 4, 4));
            pos += 8;
            if (offset + (long)size <= fs.Length)
                entries.Add(new ExtraEntry(name, offset, size, magic.ToUpperInvariant(), sha1Key));
        }
        return entries;
    }

    public static byte[] ExtractBytes(string archivePath, long offset, long size, byte[]? xorKey)
    {
        using var fs = new FileStream(archivePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        fs.Seek(offset, SeekOrigin.Begin);
        byte[] buf = new byte[size];
        fs.ReadExactly(buf);
        if (xorKey is { Length: > 0 })
        {
            for (int i = 0; i < buf.Length; i++)
                buf[i] ^= xorKey[i % xorKey.Length];
        }
        return buf;
    }
}

/// <summary>
/// SiglusEngine / RealLive (.ovk) Ogg Vorbis container reader.
/// </summary>
public static class OvkReader
{
    public static List<ExtraEntry> ReadEntries(string archivePath)
    {
        var entries = new List<ExtraEntry>();
        using var fs = new FileStream(archivePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        if (fs.Length < 20) return entries;
        Span<byte> cntBuf = stackalloc byte[4];
        fs.ReadExactly(cntBuf);
        int count = BinaryPrimitives.ReadInt32LittleEndian(cntBuf);
        if (count <= 0 || count > 200000 || 4L + count * 16L > fs.Length) return entries;

        byte[] table = new byte[count * 16];
        fs.ReadExactly(table);
        Span<byte> sig = stackalloc byte[4];

        // Validate first entry looks like OggS or valid offset
        for (int i = 0; i < count; i++)
        {
            int p = i * 16;
            uint size = BinaryPrimitives.ReadUInt32LittleEndian(table.AsSpan(p, 4));
            uint offset = BinaryPrimitives.ReadUInt32LittleEndian(table.AsSpan(p + 4, 4));
            uint id = BinaryPrimitives.ReadUInt32LittleEndian(table.AsSpan(p + 8, 4));
            if (size == 0 || offset < 4L + count * 16L || offset + (long)size > fs.Length)
                return new List<ExtraEntry>();

            if (i == 0)
            {
                fs.Seek(offset, SeekOrigin.Begin);
                fs.ReadExactly(sig);
                if (!(sig[0] == 'O' && sig[1] == 'g' && sig[2] == 'g' && sig[3] == 'S'))
                    return new List<ExtraEntry>();
            }
            string baseName = Path.GetFileNameWithoutExtension(archivePath);
            entries.Add(new ExtraEntry($"{baseName}_{id:D4}.ogg", offset, size, "OVK"));
        }
        return entries;
    }
}

/// <summary>
/// VisualArt's / RealLive / SiglusEngine (.nwa) PCM and DPCM decoder -> standard RIFF WAV.
/// Based on vgmstream / nwatowav specification.
/// </summary>
public static class NwaDecoder
{
    public static bool TryProbeDuration(byte[] nwaData, out double seconds)
    {
        seconds = 0;
        if (nwaData.Length < 44) return false;
        short ch = BinaryPrimitives.ReadInt16LittleEndian(nwaData.AsSpan(0, 2));
        short bps = BinaryPrimitives.ReadInt16LittleEndian(nwaData.AsSpan(2, 2));
        int sr = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(4, 4));
        int sampleCount = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x1c, 4));
        if ((ch != 1 && ch != 2) || (bps != 8 && bps != 16) || sr < 8000 || sr > 192000) return false;
        if (sampleCount > 0)
        {
            seconds = sampleCount / (double)(sr * ch);
            return true;
        }
        return false;
    }

    public static byte[] DecodeToWav(byte[] nwaData)
    {
        if (nwaData.Length < 44) throw new InvalidDataException("NWA file too small.");
        int channels = BinaryPrimitives.ReadInt16LittleEndian(nwaData.AsSpan(0x00, 2));
        int bps = BinaryPrimitives.ReadInt16LittleEndian(nwaData.AsSpan(0x02, 2));
        int freq = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x04, 4));
        int compLevel = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x08, 4));
        int blocks = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x10, 4));
        int dataSize = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x14, 4));
        int compDataSize = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x18, 4));
        int sampleCount = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x1c, 4));
        int blockSize = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x20, 4));
        int restSize = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x24, 4));

        if (channels != 1 && channels != 2) throw new InvalidDataException("Invalid NWA channels.");
        if (bps != 8 && bps != 16) throw new InvalidDataException("Invalid NWA bps.");

        // Uncompressed raw PCM
        if (compLevel == -1 || blocks == 0 || compDataSize == 0 || blockSize == 0 || restSize == 0)
        {
            int rawStart = 44;
            int rawLen = Math.Min(dataSize > 0 ? dataSize : nwaData.Length - rawStart, nwaData.Length - rawStart);
            byte[] rawPcm = new byte[rawLen];
            Buffer.BlockCopy(nwaData, rawStart, rawPcm, 0, rawLen);
            return WrapWav(rawPcm, freq, channels, bps);
        }

        if (compLevel < 0 || compLevel > 5 || blocks <= 0 || 0x2c + blocks * 4 > nwaData.Length)
            throw new InvalidDataException("Unsupported or corrupt NWA header.");

        int[] offsets = new int[blocks];
        for (int i = 0; i < blocks; i++)
            offsets[i] = BinaryPrimitives.ReadInt32LittleEndian(nwaData.AsSpan(0x2c + i * 4, 4));

        bool useRunLength = (channels == 2 && bps == 16 && compLevel == 2)
            ? false
            : (compLevel == 5 && channels != 2);

        using var pcmStream = new MemoryStream(sampleCount * 2);
        Span<byte> outSample = stackalloc byte[2];

        for (int b = 0; b < blocks; b++)
        {
            int curBlockSamples = (b != blocks - 1) ? blockSize : restSize;
            int startOff = offsets[b];
            int endOff = (b != blocks - 1) ? offsets[b + 1] : nwaData.Length;
            if (startOff < 0 || startOff >= nwaData.Length || endOff <= startOff) break;

            int pos = startOff;
            short[] d = new short[2];
            for (int c = 0; c < channels; c++)
            {
                if (bps == 8)
                {
                    d[c] = (sbyte)nwaData[pos++];
                }
                else
                {
                    d[c] = BinaryPrimitives.ReadInt16LittleEndian(nwaData.AsSpan(pos, 2));
                    pos += 2;
                }
            }

            int shift = 0;
            int flip = 0;
            int runLength = 0;

            int GetBits(int bits)
            {
                if (shift > 8)
                {
                    pos++;
                    shift -= 8;
                }
                int lo = pos < nwaData.Length ? nwaData[pos] : 0;
                int hi = (pos + 1) < nwaData.Length ? nwaData[pos + 1] : 0;
                int word = lo | (hi << 8);
                int ret = (word >> shift) & ((1 << bits) - 1);
                shift += bits;
                return ret;
            }

            for (int i = 0; i < curBlockSamples; i++)
            {
                if (runLength == 0)
                {
                    int type = GetBits(3);
                    if (type == 7)
                    {
                        if (GetBits(1) == 1)
                        {
                            d[flip] = 0;
                        }
                        else
                        {
                            int bits = compLevel >= 3 ? 8 : 8 - compLevel;
                            int sh = compLevel >= 3 ? 9 : 2 + 7 + compLevel;
                            int mask1 = 1 << (bits - 1);
                            int mask2 = mask1 - 1;
                            int val = GetBits(bits);
                            if ((val & mask1) != 0)
                                d[flip] = unchecked((short)(d[flip] - ((val & mask2) << sh)));
                            else
                                d[flip] = unchecked((short)(d[flip] + ((val & mask2) << sh)));
                        }
                    }
                    else if (type != 0)
                    {
                        int bits = compLevel >= 3 ? compLevel + 3 : 5 - compLevel;
                        int sh = compLevel >= 3 ? 1 + type : 2 + type + compLevel;
                        int mask1 = 1 << (bits - 1);
                        int mask2 = mask1 - 1;
                        int val = GetBits(bits);
                        if ((val & mask1) != 0)
                            d[flip] = unchecked((short)(d[flip] - ((val & mask2) << sh)));
                        else
                            d[flip] = unchecked((short)(d[flip] + ((val & mask2) << sh)));
                    }
                    else if (useRunLength)
                    {
                        runLength = GetBits(1);
                        if (runLength == 1)
                        {
                            runLength = GetBits(2);
                            if (runLength == 3)
                                runLength = GetBits(8);
                        }
                    }
                }
                else
                {
                    runLength--;
                }

                short sampleVal = bps == 8 ? unchecked((short)(d[flip] * 256)) : d[flip];
                BinaryPrimitives.WriteInt16LittleEndian(outSample, sampleVal);
                pcmStream.Write(outSample);
                if (channels == 2) flip ^= 1;
            }
        }

        return WrapWav(pcmStream.ToArray(), freq, channels, 16);
    }

    public static byte[] WrapWav(byte[] pcmData, int sampleRate, int channels, int bps)
    {
        using var ms = new MemoryStream(44 + pcmData.Length);
        using var bw = new BinaryWriter(ms, Encoding.ASCII, true);
        int byteRate = sampleRate * channels * (bps / 8);
        short blockAlign = (short)(channels * (bps / 8));
        bw.Write(Encoding.ASCII.GetBytes("RIFF"));
        bw.Write(36 + pcmData.Length);
        bw.Write(Encoding.ASCII.GetBytes("WAVE"));
        bw.Write(Encoding.ASCII.GetBytes("fmt "));
        bw.Write(16);
        bw.Write((short)1);
        bw.Write((short)channels);
        bw.Write(sampleRate);
        bw.Write(byteRate);
        bw.Write(blockAlign);
        bw.Write((short)bps);
        bw.Write(Encoding.ASCII.GetBytes("data"));
        bw.Write(pcmData.Length);
        bw.Write(pcmData);
        return ms.ToArray();
    }
}

/// <summary>
/// RPGMaker MV/MZ (.rpgmvo / .ogg_ / .m4a_) decryption helper.
/// </summary>
public static class RpgMakerDecoder
{
    public static byte[]? TryFindKey(string gameRoot)
    {
        foreach (var rel in new[] { @"www\data\System.json", @"data\System.json" })
        {
            var p = Path.Combine(gameRoot, rel);
            if (!File.Exists(p)) continue;
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(p));
                if (doc.RootElement.TryGetProperty("encryptionKey", out var kProp))
                {
                    var hex = kProp.GetString();
                    if (!string.IsNullOrWhiteSpace(hex) && hex.Length == 32)
                        return Convert.FromHexString(hex);
                }
            }
            catch { }
        }
        return null;
    }

    public static byte[] Decrypt(byte[] encrypted, byte[]? key, string ext)
    {
        if (encrypted.Length <= 16) return encrypted;
        // Strip 16-byte RPGMV header
        int payloadLen = encrypted.Length - 16;
        byte[] outBytes = new byte[payloadLen];
        Buffer.BlockCopy(encrypted, 16, outBytes, 0, payloadLen);
        if (key is { Length: 16 })
        {
            for (int i = 0; i < Math.Min(16, outBytes.Length); i++)
                outBytes[i] ^= key[i];
        }
        else if (ext.Contains("ogg"))
        {
            // Recover OggS magic for first 4 bytes if unkeyed standard Ogg header
            byte[] oggHdr = { (byte)'O', (byte)'g', (byte)'g', (byte)'S', 0x00, 0x02 };
            // Only overwrite if not already OggS
            if (!(outBytes[0] == 'O' && outBytes[1] == 'g' && outBytes[2] == 'g' && outBytes[3] == 'S'))
            {
                for (int i = 0; i < Math.Min(oggHdr.Length, outBytes.Length); i++)
                    outBytes[i] = oggHdr[i];
            }
        }
        return outBytes;
    }
}

/// <summary>
/// Carves uncompressed OggS / RIFF WAVE / PCM FSB5 streams from Unity .resource / .resS files.
/// </summary>
public static class UnityAudioCarver
{
    public static List<ExtraEntry> ScanResource(string filePath)
    {
        var entries = new List<ExtraEntry>();
        var fi = new FileInfo(filePath);
        if (fi.Length > 512L * 1024 * 1024) return entries; // cap at 512MB
        byte[] data = File.ReadAllBytes(filePath);
        string baseName = Path.GetFileNameWithoutExtension(filePath);

        // Scan for RIFF....WAVE chunks
        int idx = 0;
        int wavIdx = 0;
        while (idx + 12 < data.Length)
        {
            int found = Array.IndexOf(data, (byte)'R', idx);
            if (found < 0 || found + 12 >= data.Length) break;
            if (data[found + 1] == 'I' && data[found + 2] == 'F' && data[found + 3] == 'F' &&
                data[found + 8] == 'W' && data[found + 9] == 'A' && data[found + 10] == 'V' && data[found + 11] == 'E')
            {
                uint riffSz = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(found + 4, 4));
                long total = 8L + riffSz;
                if (total > 44 && found + total <= data.Length)
                {
                    entries.Add(new ExtraEntry($"{baseName}_wav_{++wavIdx:D3}.wav", found, total, "UNITY"));
                    idx = (int)(found + total);
                    continue;
                }
            }
            idx = found + 1;
        }

        // Scan for FSB5 PCM8/16/24/32/Float
        idx = 0;
        int fsbIdx = 0;
        while (idx + 28 < data.Length)
        {
            int found = Array.IndexOf(data, (byte)'F', idx);
            if (found < 0 || found + 28 >= data.Length) break;
            if (data[found + 1] == 'S' && data[found + 2] == 'B' && data[found + 3] == '5')
            {
                uint ver = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(found + 4, 4));
                uint numSamples = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(found + 8, 4));
                uint shdrSz = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(found + 12, 4));
                uint nameSz = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(found + 16, 4));
                uint dataSz = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(found + 20, 4));
                uint mode = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(found + 24, 4));
                long hdrLen = ver == 1 ? 60 : 64;
                long total = hdrLen + shdrSz + nameSz + dataSz;
                // Mode 1=PCM8, 2=PCM16
                if ((mode == 1 || mode == 2) && numSamples == 1 && total <= data.Length - found)
                {
                    entries.Add(new ExtraEntry($"{baseName}_fsb_{++fsbIdx:D3}.wav", found, total, "UNITY_FSB", AuxInt: (int)mode));
                }
                idx = found + 4;
                continue;
            }
            idx = found + 1;
        }
        return entries;
    }

    public static byte[] ExtractFsb5Pcm(byte[] raw)
    {
        uint ver = BinaryPrimitives.ReadUInt32LittleEndian(raw.AsSpan(4, 4));
        uint shdrSz = BinaryPrimitives.ReadUInt32LittleEndian(raw.AsSpan(12, 4));
        uint nameSz = BinaryPrimitives.ReadUInt32LittleEndian(raw.AsSpan(16, 4));
        uint dataSz = BinaryPrimitives.ReadUInt32LittleEndian(raw.AsSpan(20, 4));
        uint mode = BinaryPrimitives.ReadUInt32LittleEndian(raw.AsSpan(24, 4));
        int hdrLen = ver == 1 ? 60 : 64;
        ulong info = BinaryPrimitives.ReadUInt64LittleEndian(raw.AsSpan(hdrLen, 8));
        int channels = ((info >> 5) & 1) == 1 ? 2 : 1;
        int freqIdx = (int)((info >> 1) & 0xF);
        int[] freqs = { 8000, 11000, 11025, 16000, 22050, 24000, 32000, 44100, 48000 };
        int sampleRate = freqIdx < freqs.Length ? freqs[freqIdx] : 44100;
        int bps = mode == 1 ? 8 : 16;
        int dataOff = (int)(hdrLen + shdrSz + nameSz);
        byte[] pcm = new byte[Math.Min((int)dataSz, raw.Length - dataOff)];
        Buffer.BlockCopy(raw, dataOff, pcm, 0, pcm.Length);
        return NwaDecoder.WrapWav(pcm, sampleRate, channels, bps);
    }

    public static double ProbeDuration(string filePath, ExtraEntry entry)
    {
        try
        {
            if (entry.Size < 44) return 0;
            using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            fs.Seek(entry.Offset, SeekOrigin.Begin);
            int headerBytes = (int)Math.Min(4096, entry.Size);
            byte[] buf = new byte[headerBytes];
            fs.ReadExactly(buf);

            if (entry.Container == "UNITY")
            {
                if (headerBytes < 36 || buf[0] != 'R' || buf[1] != 'I' || buf[2] != 'F' || buf[3] != 'F')
                    return 0;

                int pos = 12;
                int byteRate = 0;
                uint dataSize = 0;
                while (pos + 8 <= buf.Length)
                {
                    uint chunkSz = BinaryPrimitives.ReadUInt32LittleEndian(buf.AsSpan(pos + 4, 4));
                    if (buf[pos] == 'f' && buf[pos + 1] == 'm' && buf[pos + 2] == 't' && buf[pos + 3] == ' ' &&
                        chunkSz >= 16 && pos + 8 + 12 <= buf.Length)
                    {
                        byteRate = BinaryPrimitives.ReadInt32LittleEndian(buf.AsSpan(pos + 8 + 8, 4));
                    }
                    else if (buf[pos] == 'd' && buf[pos + 1] == 'a' && buf[pos + 2] == 't' && buf[pos + 3] == 'a')
                    {
                        dataSize = chunkSz;
                        break;
                    }
                    long next = pos + 8L + chunkSz + (chunkSz & 1);
                    if (next <= pos || next > buf.Length) break;
                    pos = (int)next;
                }
                return byteRate > 0 && dataSize > 0 ? dataSize / (double)byteRate : 0;
            }

            if (entry.Container == "UNITY_FSB" && headerBytes >= 68)
            {
                uint ver = BinaryPrimitives.ReadUInt32LittleEndian(buf.AsSpan(4, 4));
                uint dataSz = BinaryPrimitives.ReadUInt32LittleEndian(buf.AsSpan(20, 4));
                uint mode = BinaryPrimitives.ReadUInt32LittleEndian(buf.AsSpan(24, 4));
                int hdrLen = ver == 1 ? 60 : 64;
                if (hdrLen + 8 > buf.Length) return 0;
                ulong info = BinaryPrimitives.ReadUInt64LittleEndian(buf.AsSpan(hdrLen, 8));
                int channels = ((info >> 5) & 1) == 1 ? 2 : 1;
                int freqIdx = (int)((info >> 1) & 0xF);
                int[] freqs = { 8000, 11000, 11025, 16000, 22050, 24000, 32000, 44100, 48000 };
                int sampleRate = freqIdx < freqs.Length ? freqs[freqIdx] : 44100;
                int bytesPerSample = mode == 1 ? 1 : 2;
                int byteRate = sampleRate * channels * bytesPerSample;
                return byteRate > 0 ? dataSz / (double)byteRate : 0;
            }
        }
        catch { }
        return 0;
    }
}

/// <summary>
/// Ensures extracted audio is playable in Chromium <audio> by transcoding WMA / AIFF / non-PCM WAV / NWA to 16-bit PCM WAV.
/// </summary>
public static class AudioTranscoder
{
    public static (byte[] data, string ext, string mime) NormalizeForWebAudio(byte[] raw, string hintExt)
    {
        string ext = hintExt.ToLowerInvariant();
        if (ext == ".nwa")
        {
            var wav = NwaDecoder.DecodeToWav(raw);
            return (wav, ".wav", "audio/wav");
        }

        // Magic sniffing
        if (raw.Length >= 4)
        {
            if (raw[0] == 'O' && raw[1] == 'g' && raw[2] == 'g' && raw[3] == 'S')
            {
                bool isOpus = raw.Length >= 36 && Encoding.ASCII.GetString(raw, 28, 8) == "OpusHead";
                return isOpus ? (raw, ".opus", "audio/ogg; codecs=opus") : (raw, ".ogg", "audio/ogg");
            }
            if (raw[0] == 'f' && raw[1] == 'L' && raw[2] == 'a' && raw[3] == 'C')
                return (raw, ".flac", "audio/flac");
            if ((raw[0] == 'I' && raw[1] == 'D' && raw[2] == '3') || (raw[0] == 0xFF && (raw[1] & 0xE0) == 0xE0))
                return (raw, ".mp3", "audio/mpeg");
            if (raw.Length >= 12 && raw[4] == 'f' && raw[5] == 't' && raw[6] == 'y' && raw[7] == 'p')
                return (raw, ".m4a", "audio/mp4");
            if (raw.Length >= 12 && raw[0] == 'R' && raw[1] == 'I' && raw[2] == 'F' && raw[3] == 'F' &&
                raw[8] == 'W' && raw[9] == 'A' && raw[10] == 'V' && raw[11] == 'E')
            {
                // Check WAV wFormatTag (at fmt chunk) - Chromium only plays PCM (1) or IEEE Float (3)
                if (IsStandardPcmWav(raw))
                    return (raw, ".wav", "audio/wav");
                return (TranscodeViaNAudio(raw, ".wav"), ".wav", "audio/wav");
            }
        }

        if (ext == ".wma" || ext == ".aif" || ext == ".aiff" || ext == ".aac")
        {
            try
            {
                return (TranscodeViaNAudio(raw, ext), ".wav", "audio/wav");
            }
            catch
            {
                if (ext == ".aac") return (raw, ".aac", "audio/aac");
            }
        }

        return ext switch
        {
            ".opus" => (raw, ".opus", "audio/ogg; codecs=opus"),
            ".flac" => (raw, ".flac", "audio/flac"),
            ".mp3" => (raw, ".mp3", "audio/mpeg"),
            ".m4a" => (raw, ".m4a", "audio/mp4"),
            ".wav" => (raw, ".wav", "audio/wav"),
            _ => (raw, ".ogg", "audio/ogg")
        };
    }

    private static bool IsStandardPcmWav(byte[] wav)
    {
        try
        {
            using var ms = new MemoryStream(wav, false);
            using var reader = new WaveFileReader(ms);
            return reader.WaveFormat.Encoding == WaveFormatEncoding.Pcm ||
                   reader.WaveFormat.Encoding == WaveFormatEncoding.IeeeFloat;
        }
        catch { return false; }
    }

    private static byte[] TranscodeViaNAudio(byte[] raw, string ext)
    {
        string tmpIn = Path.Combine(Path.GetTempPath(), $"mb_in_{Guid.NewGuid():N}{ext}");
        string tmpOut = Path.Combine(Path.GetTempPath(), $"mb_out_{Guid.NewGuid():N}.wav");
        try
        {
            File.WriteAllBytes(tmpIn, raw);
            if (ext == ".wav")
            {
                using var reader = new WaveFileReader(tmpIn);
                using var pcm = WaveFormatConversionStream.CreatePcmStream(reader);
                WaveFileWriter.CreateWaveFile(tmpOut, pcm);
            }
            else if (ext == ".aif" || ext == ".aiff")
            {
                using var reader = new AiffFileReader(tmpIn);
                using var pcm = WaveFormatConversionStream.CreatePcmStream(reader);
                WaveFileWriter.CreateWaveFile(tmpOut, pcm);
            }
            else
            {
                using var reader = new MediaFoundationReader(tmpIn);
                WaveFileWriter.CreateWaveFile(tmpOut, reader);
            }
            return File.ReadAllBytes(tmpOut);
        }
        finally
        {
            try { File.Delete(tmpIn); } catch { }
            try { File.Delete(tmpOut); } catch { }
        }
    }

    public static double TryProbeLooseFileDuration(string filePath)
    {
        try
        {
            string ext = Path.GetExtension(filePath).ToLowerInvariant();
            if (ext is ".wav")
            {
                using var reader = new WaveFileReader(filePath);
                return reader.TotalTime.TotalSeconds;
            }
            if (ext is ".aif" or ".aiff")
            {
                using var reader = new AiffFileReader(filePath);
                return reader.TotalTime.TotalSeconds;
            }
            if (ext is ".wma" or ".aac" or ".m4a" or ".mp3")
            {
                using var reader = new MediaFoundationReader(filePath);
                return reader.TotalTime.TotalSeconds;
            }
        }
        catch { }
        return 0;
    }
}
