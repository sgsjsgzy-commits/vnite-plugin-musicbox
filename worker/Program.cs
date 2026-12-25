using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using MusicBox.Core.Archives;
using MusicBox.Core.Audio;
using MusicBox.Core.Models;

namespace MusicBoxWorker;

public sealed record TrackDto(
    string Id,
    string Title,
    string FileName,
    string RelativeFolder,
    string Container,
    string ArchiveName,
    int Kind, // 0=Bgm, 1=Voice, 2=SoundEffects
    double DurationSeconds,
    string ArchivePath,
    string EntryPath,
    string FilePath,
    long Offset,
    long StoredLength,
    long UnpackedLength,
    string? TitleSource = null,
    string? Artist = null
);

public sealed record ScanResultDto(
    string GameName,
    string GamePath,
    string ScannedAt,
    double ScanDurationSeconds,
    List<TrackDto> Tracks,
    List<string> Warnings,
    bool IncludeVoiceAndSe = false,
    double? MinMusicMinutes = null
);

internal static class Program
{
    private static readonly HashSet<string> LooseAudioExts = new(StringComparer.OrdinalIgnoreCase)
    {
        ".ogg", ".opus", ".flac", ".mp3", ".wav", ".m4a", ".aac", ".wma", ".aif", ".aiff", ".nwa", ".owp", ".rpgmvo", ".ogg_", ".m4a_"
    };

    private static readonly HashSet<string> ArchiveExts = new(StringComparer.OrdinalIgnoreCase)
    {
        ".xp3", ".ypf", ".arc", ".pac", ".pak", ".pack", ".pck", ".pfs", ".ovk", ".rpa", ".afa", ".nsa", ".lac", ".int", ".noa", ".bin", ".dat"
    };

    private static readonly HashSet<string> SkipDirNames = new(StringComparer.OrdinalIgnoreCase)
    {
        ".musicbox", ".git", "save", "saves", "savedata", "save_data", "screenshot", "screenshots", "font", "fonts", "locales", "manuals", "manual"
    };

    private static readonly Regex NaturalNumRegex = new(@"\d+", RegexOptions.Compiled);

    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length < 1)
        {
            Console.Error.WriteLine("Usage: MusicBoxWorker <scan|extract> ...");
            return 2;
        }

        bool includeVoiceSe = args.Any(a => a == "--include-voice");
        double? minMusicMinutes = null;
        for (int i = 1; i < args.Length; i++)
        {
            if (args[i] == "--min-minutes" && i + 1 < args.Length &&
                double.TryParse(args[i + 1], NumberStyles.Float, CultureInfo.InvariantCulture, out double mins) &&
                mins > 0)
            {
                minMusicMinutes = Math.Clamp(mins, 0.01, 1440.0);
            }
        }

        try
        {
            return args[0] switch
            {
                "scan" when args.Length >= 4 => RunScan(args[1], args[2], args[3], includeVoiceSe, minMusicMinutes),
                "extract" when args.Length >= 3 => RunExtract(args[1], args[2]),
                _ => 2
            };
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.ToString());
            return 1;
        }
    }

    private static int RunScan(string gameName, string gamePath, string outJsonPath, bool includeVoiceSe, double? minMusicMinutes)
    {
        var sw = Stopwatch.StartNew();
        var tracks = new List<TrackDto>();
        var warnings = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        double minMusicSeconds = minMusicMinutes.HasValue ? minMusicMinutes.Value * 60.0 : 0.0;

        if (!Directory.Exists(gamePath))
        {
            warnings.Add($"目录不存在: {gamePath}");
            WriteScanResult(outJsonPath, new ScanResultDto(gameName, gamePath, DateTime.UtcNow.ToString("O"), 0, tracks, warnings, includeVoiceSe, minMusicMinutes));
            return 0;
        }

        foreach (var file in EnumerateSafeFiles(gamePath))
        {
            string ext = Path.GetExtension(file);
            string relDir = Path.GetRelativePath(gamePath, Path.GetDirectoryName(file) ?? gamePath);
            if (relDir == ".") relDir = "";
            string fileName = Path.GetFileName(file);

            if (LooseAudioExts.Contains(ext) || (ext.Equals(".v", StringComparison.OrdinalIgnoreCase) && IsMoonstoneAudioFolder(relDir, "v")))
            {
                if (!includeVoiceSe && IsLikelyVoiceOrSeFolder(relDir, fileName)) continue;
                ScanLooseFile(file, fileName, relDir, ext, tracks, seen, includeVoiceSe, minMusicSeconds);
                continue;
            }

            if (ext.Equals(".pfs", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    var pfsEntries = PfsReader.ReadEntries(file, out var key);
                    foreach (var entry in pfsEntries)
                    {
                        string eExt = Path.GetExtension(entry.EntryPath);
                        if (!LooseAudioExts.Contains(eExt) && !eExt.Equals(".ogg", StringComparison.OrdinalIgnoreCase)) continue;
                        int kind = ClassifyTrack(entry.EntryPath, fileName, relDir);
                        if (!includeVoiceSe && kind != 0) continue;
                        double dur = 0;
                        TrackTags tags = default;
                        if (kind == 0 && entry.Size > 0 && entry.Size < 64 * 1024 * 1024)
                        {
                            try
                            {
                                var bytes = PfsReader.ExtractBytes(file, entry.Offset, entry.Size, key);
                                using var ms = new MemoryStream(bytes, false);
                                tags = TrackTags.Read(ms, entry.EntryPath);
                                dur = tags.DurationSeconds > 0 ? tags.DurationSeconds : AudioProbe.GetDuration(ms, entry.EntryPath, file);
                            }
                            catch { }
                        }
                        kind = ApplyDurationRule(kind, dur, entry.EntryPath, fileName, relDir, minMusicSeconds);
                        if (!includeVoiceSe && kind != 0) continue;
                        AddTrack(tracks, seen, entry.EntryPath, relDir, entry.Container, fileName, kind, dur, file, entry.EntryPath, "", entry.Offset, entry.Size, entry.Size, tags);
                    }
                }
                catch (Exception ex)
                {
                    warnings.Add($"{fileName}: {ex.Message}");
                }
                continue;
            }

            bool isOvk = ext.Equals(".ovk", StringComparison.OrdinalIgnoreCase);
            if (isOvk || fileName.Equals("Bgm.arc", StringComparison.OrdinalIgnoreCase))
            {
                if (isOvk && !includeVoiceSe && IsLikelyVoiceOrSeFolder(relDir, fileName)) continue;
                try
                {
                    var oggEntries = isOvk ? OvkReader.ReadEntries(file) : EnsembleOggArc.TryRead(file);
                    foreach (var entry in oggEntries ?? [])
                    {
                        int kind = ClassifyTrack(entry.EntryPath, fileName, relDir);
                        if (!includeVoiceSe && kind != 0) continue;
                        double dur = 0;
                        TrackTags tags = default;
                        if (kind == 0 && entry.Size < 64 * 1024 * 1024)
                        {
                            try
                            {
                                var bytes = ReadFileSlice(file, entry.Offset, entry.Size);
                                using var ms = new MemoryStream(bytes, false);
                                tags = TrackTags.Read(ms, entry.EntryPath);
                                dur = tags.DurationSeconds > 0 ? tags.DurationSeconds : AudioProbe.GetDuration(ms, entry.EntryPath, file);
                            }
                            catch { }
                        }
                        kind = ApplyDurationRule(kind, dur, entry.EntryPath, fileName, relDir, minMusicSeconds);
                        if (!includeVoiceSe && kind != 0) continue;
                        AddTrack(tracks, seen, entry.EntryPath, relDir, entry.Container, fileName, kind, dur, file, entry.EntryPath, "", entry.Offset, entry.Size, entry.Size, tags);
                    }
                    if (oggEntries != null) continue;
                }
                catch (Exception ex)
                {
                    warnings.Add($"{fileName}: {ex.Message}");
                }
                if (isOvk) continue;
            }

            if (ext.Equals(".resource", StringComparison.OrdinalIgnoreCase) || ext.Equals(".resS", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    var uEntries = UnityAudioCarver.ScanResource(file);
                    foreach (var entry in uEntries)
                    {
                        double dur = UnityAudioCarver.ProbeDuration(file, entry);
                        int kind = dur > 0
                            ? ((minMusicSeconds > 0 ? dur < minMusicSeconds : dur < 15.0) ? 2 : 0)
                            : (entry.Size < 512 * 1024 ? 2 : 0);
                        if (!includeVoiceSe && kind != 0) continue;
                        AddTrack(tracks, seen, entry.EntryPath, relDir, entry.Container, fileName, kind, dur, file, entry.EntryPath, "", entry.Offset, entry.Size, entry.Size);
                    }
                }
                catch (Exception ex)
                {
                    warnings.Add($"{fileName}: {ex.Message}");
                }
                continue;
            }

            if (ArchiveExts.Contains(ext) && !ShouldSkipNonAudioArchive(fileName, file, includeVoiceSe))
            {
                try
                {
                    using var reader = ArchiveRegistry.TryOpen(file);
                    if (reader == null) continue;
                    foreach (var entry in reader.Entries)
                    {
                        string ePath = string.IsNullOrWhiteSpace(entry.EntryPath) ? entry.Name : entry.EntryPath;
                        string eExt = Path.GetExtension(ePath);
                        if (!LooseAudioExts.Contains(eExt) && !AudioProbe.IsPlayableExtension(eExt)) continue;

                        int kind = ClassifyTrack(ePath, fileName, relDir);
                        if (!includeVoiceSe && kind != 0) continue;
                        double dur = 0;
                        TrackTags tags = default;
                        if (kind == 0 && entry.UnpackedLength is > 0 and < 64 * 1024 * 1024)
                        {
                            try
                            {
                                using var stream = reader.OpenEntryStream(entry);
                                if (stream != null)
                                {
                                    using var ms = new MemoryStream();
                                    stream.CopyTo(ms);
                                    ms.Position = 0;
                                    tags = TrackTags.Read(ms, ePath);
                                    dur = tags.DurationSeconds > 0 ? tags.DurationSeconds : AudioProbe.GetDuration(ms, ePath, file);
                                }
                            }
                            catch { }
                        }
                        kind = ApplyDurationRule(kind, dur, ePath, fileName, relDir, minMusicSeconds);
                        if (!includeVoiceSe && kind != 0) continue;

                        AddTrack(tracks, seen, ePath, relDir, reader.FormatName, fileName, kind, dur, file, entry.EntryPath, "", entry.Offset, entry.StoredLength, entry.UnpackedLength, tags);
                    }
                }
                catch (Exception ex)
                {
                    warnings.Add($"{fileName}: {ex.Message}");
                }
            }
        }

        // Preserve the original sequence even when file tags supply different titles.
        var sorted = tracks
            .OrderBy(t => t.Kind)
            .ThenBy(t => NaturalKey(t.FileName), StringComparer.OrdinalIgnoreCase)
            .ToList();

        sw.Stop();
        WriteScanResult(outJsonPath, new ScanResultDto(gameName, gamePath, DateTime.UtcNow.ToString("O"), Math.Round(sw.Elapsed.TotalSeconds, 2), sorted, warnings, includeVoiceSe, minMusicMinutes));
        return 0;
    }

    private static void ScanLooseFile(string file, string fileName, string relDir, string ext, List<TrackDto> tracks, HashSet<string> seen, bool includeVoiceSe, double minMusicSeconds)
    {
        int kind = ClassifyTrack(fileName, "", relDir);
        if (!includeVoiceSe && kind != 0) return;
        double dur = 0;
        TrackTags tags = default;
        long len = new FileInfo(file).Length;

        if (ext.Equals(".v", StringComparison.OrdinalIgnoreCase))
        {
            if (len < 4) return;
            byte[] magic = ReadFileSlice(file, 0, 4);
            if (!magic.AsSpan().SequenceEqual("OggS"u8)) return;
        }

        string? overrideContainer = null;

        if (kind == 0 || len < 20 * 1024 * 1024)
        {
            try
            {
                if (ext.Equals(".nwa", StringComparison.OrdinalIgnoreCase))
                {
                    byte[] hdr = ReadFileSlice(file, 0, Math.Min(64, len));
                    NwaDecoder.TryProbeDuration(hdr, out dur);
                }
                else if (ext.Equals(".owp", StringComparison.OrdinalIgnoreCase))
                {
                    using var r = XorOggReader.TryOpen(file);
                    if (r != null && r.Entries.Count > 0)
                    {
                        using var s = r.OpenEntryStream(r.Entries[0]);
                        if (s != null)
                        {
                            if (kind == 0) tags = TrackTags.Read(s, Path.ChangeExtension(fileName, ".ogg"));
                            dur = AudioProbe.GetDuration(s);
                        }
                    }
                }
                else if (kind == 0)
                {
                    bool isOggExt = ext.Equals(".ogg", StringComparison.OrdinalIgnoreCase);
                    bool startsWithOggS = false;
                    if (isOggExt && len >= 4)
                    {
                        byte[] magic = ReadFileSlice(file, 0, 4);
                        startsWithOggS = magic.AsSpan().SequenceEqual("OggS"u8);
                    }

                    if (!isOggExt || startsWithOggS)
                    {
                        using var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                        tags = TrackTags.Read(fs, fileName);
                        dur = tags.DurationSeconds > 0 ? tags.DurationSeconds : AudioProbe.GetDuration(fs, fileName, file);
                        if (dur <= 0 && (ext.Equals(".wma", StringComparison.OrdinalIgnoreCase) || ext.Equals(".aac", StringComparison.OrdinalIgnoreCase)))
                            dur = AudioTranscoder.TryProbeLooseFileDuration(file);
                    }

                    if (isOggExt && dur <= 0 && MoonstoneEncryptedOgg.TryProbeDuration(file, out double moonstoneDur))
                    {
                        dur = moonstoneDur;
                        overrideContainer = MoonstoneEncryptedOgg.Format;
                    }
                }
            }
            catch { }
        }

        kind = ApplyDurationRule(kind, dur, fileName, "", relDir, minMusicSeconds);
        if (!includeVoiceSe && kind != 0) return;

        string container = overrideContainer ?? ext.TrimStart('.').ToUpperInvariant();
        if (overrideContainer == null)
        {
            if (ext.Equals(".v", StringComparison.OrdinalIgnoreCase))
                container = "OGG";
            else if (ext.Equals(".rpgmvo", StringComparison.OrdinalIgnoreCase) || ext.EndsWith("_"))
                container = "RPGMV";
        }
        AddTrack(tracks, seen, fileName, relDir, container, "", kind, dur, "", "", file, 0, len, len, tags);
    }

    private static int ApplyDurationRule(int kind, double dur, string entryPath, string archiveName, string relDir, double minMusicSeconds)
    {
        if (minMusicSeconds > 0)
        {
            if (kind == 0 && dur > 0 && dur < minMusicSeconds)
                return 2;
            return kind;
        }

        if (kind == 0 && dur > 0 && dur < 15.0 && !HasMusicHint(entryPath, archiveName, relDir))
            return 2;

        return kind;
    }

    private static int RunExtract(string trackJsonPath, string outDir)
    {
        var track = JsonSerializer.Deserialize<TrackDto>(File.ReadAllText(trackJsonPath), new JsonSerializerOptions { PropertyNameCaseInsensitive = true })
            ?? throw new InvalidDataException("Invalid track JSON.");
        Directory.CreateDirectory(outDir);

        byte[] raw;
        string hintExt = Path.GetExtension(track.FileName);

        if (!string.IsNullOrEmpty(track.FilePath) && File.Exists(track.FilePath))
        {
            if (track.Container == "RPGMV")
            {
                var root = FindRpgMakerRoot(Path.GetDirectoryName(track.FilePath)!);
                var key = root != null ? RpgMakerDecoder.TryFindKey(root) : null;
                raw = RpgMakerDecoder.Decrypt(File.ReadAllBytes(track.FilePath), key, hintExt);
                hintExt = hintExt.Contains("m4a", StringComparison.OrdinalIgnoreCase) ? ".m4a" : ".ogg";
            }
            else if (track.Container == "OWP" || Path.GetExtension(track.FilePath).Equals(".owp", StringComparison.OrdinalIgnoreCase))
            {
                using var r = XorOggReader.TryOpen(track.FilePath) ?? throw new InvalidDataException("Failed to open OWP.");
                using var s = r.OpenEntryStream(r.Entries[0]);
                using var ms = new MemoryStream();
                s.CopyTo(ms);
                raw = ms.ToArray();
                hintExt = ".ogg";
            }
            else
            {
                raw = File.ReadAllBytes(track.FilePath);
                bool isMoonstone = track.Container == MoonstoneEncryptedOgg.Format;
                bool needsFallbackCheck = hintExt.Equals(".ogg", StringComparison.OrdinalIgnoreCase) &&
                    (raw.Length < 4 || !raw.AsSpan(0, 4).SequenceEqual("OggS"u8));
                if (isMoonstone || needsFallbackCheck)
                {
                    if (MoonstoneEncryptedOgg.TryRecover(raw, out var recovered, out double recoveredDuration))
                    {
                        if (recoveredDuration > 0 && recoveredDuration <= MoonstoneEncryptedOgg.ShortTrackWavThresholdSeconds)
                        {
                            raw = AudioTranscoder.DecodeVorbisToWav(recovered);
                            hintExt = ".wav";
                        }
                        else
                        {
                            raw = recovered;
                            hintExt = ".ogg";
                        }
                    }
                    else if (isMoonstone)
                    {
                        throw new InvalidDataException("Failed to recover Moonstone encrypted OGG header.");
                    }
                }
            }
        }
        else if (!string.IsNullOrEmpty(track.ArchivePath) && File.Exists(track.ArchivePath))
        {
            if (track.Container is "PF8" or "PF6" or "PF2")
            {
                PfsReader.ReadEntries(track.ArchivePath, out var key);
                raw = PfsReader.ExtractBytes(track.ArchivePath, track.Offset, track.StoredLength, key);
            }
            else if (track.Container is "OVK" or EnsembleOggArc.Format)
            {
                raw = ReadFileSlice(track.ArchivePath, track.Offset, track.StoredLength);
                hintExt = ".ogg";
            }
            else if (track.Container == "UNITY")
            {
                raw = ReadFileSlice(track.ArchivePath, track.Offset, track.StoredLength);
                hintExt = ".wav";
            }
            else if (track.Container == "UNITY_FSB")
            {
                var fsbRaw = ReadFileSlice(track.ArchivePath, track.Offset, track.StoredLength);
                raw = UnityAudioCarver.ExtractFsb5Pcm(fsbRaw);
                hintExt = ".wav";
            }
            else
            {
                using var reader = ArchiveRegistry.TryOpen(track.ArchivePath) ?? throw new InvalidDataException($"Cannot open archive: {track.ArchivePath}");
                var entry = reader.Entries.FirstOrDefault(e =>
                    string.Equals(e.EntryPath, track.EntryPath, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(e.Name, track.EntryPath, StringComparison.OrdinalIgnoreCase))
                    ?? throw new FileNotFoundException($"Entry not found: {track.EntryPath}");
                using var s = reader.OpenEntryStream(entry);
                using var ms = new MemoryStream();
                s.CopyTo(ms);
                raw = ms.ToArray();
            }
        }
        else
        {
            throw new FileNotFoundException("Track source file not found.");
        }

        var (normalized, outExt, mime) = AudioTranscoder.NormalizeForWebAudio(raw, hintExt);
        string finalPath = Path.Combine(outDir, $"{track.Id}{outExt}");
        string tmpPath = finalPath + ".tmp";
        File.WriteAllBytes(tmpPath, normalized);
        File.Move(tmpPath, finalPath, true);

        Console.WriteLine(JsonSerializer.Serialize(new { path = finalPath, mime, ext = outExt, size = normalized.Length }));
        return 0;
    }

    private static IEnumerable<string> EnumerateSafeFiles(string root)
    {
        var stack = new Stack<string>();
        stack.Push(root);
        while (stack.Count > 0)
        {
            var dir = stack.Pop();
            string dirName = Path.GetFileName(dir);
            if (!dir.Equals(root, StringComparison.OrdinalIgnoreCase) && SkipDirNames.Contains(dirName))
                continue;

            string[] files = Array.Empty<string>();
            try { files = Directory.GetFiles(dir); } catch { }
            foreach (var f in files) yield return f;

            string[] subDirs = Array.Empty<string>();
            try { subDirs = Directory.GetDirectories(dir); } catch { }
            foreach (var sd in subDirs) stack.Push(sd);
        }
    }

    private static bool IsMoonstoneAudioFolder(string relDir, string kindDir)
    {
        if (string.IsNullOrEmpty(relDir)) return false;
        string normalized = ("/" + relDir.Replace('\\', '/').Trim('/') + "/").ToLowerInvariant();
        return normalized.Contains($"/res/s/{kindDir}/", StringComparison.Ordinal);
    }

    private static bool IsLikelyVoiceOrSeFolder(string relDir, string fileName)
    {
        if (IsMoonstoneAudioFolder(relDir, "e") || IsMoonstoneAudioFolder(relDir, "v"))
            return true;
        string combined = ("/" + relDir + "/" + fileName + "/").Replace('\\', '/').ToLowerInvariant();
        return combined.Contains("/koe/") || combined.Contains("/voice/") || combined.Contains("/voices/") ||
               combined.Contains("/se/") || combined.Contains("/lse/") || combined.Contains("/sfx/") ||
               combined.Contains("/wav/") || combined.Contains("/bgv/") || combined.Contains("/sysvo/") ||
               combined.Contains("/sysse/");
    }

    private static bool ShouldSkipNonAudioArchive(string fileName, string fullPath, bool includeVoiceSe)
    {
        string lower = fileName.ToLowerInvariant();
        if (lower.StartsWith("image") || lower.StartsWith("movie") || lower.StartsWith("cndate") ||
            lower.StartsWith("cg") || lower.StartsWith("ev") || lower.StartsWith("bg_") ||
            lower.StartsWith("fg") || lower.StartsWith("stand") || lower.StartsWith("chip") ||
            lower.StartsWith("script") || lower.StartsWith("video") || lower.StartsWith("rule"))
        {
            return true;
        }
        if (!includeVoiceSe && (lower.StartsWith("pcm_") || lower.StartsWith("voice") || lower.StartsWith("koe") || lower.StartsWith("se.") || lower.StartsWith("se_")))
        {
            return true;
        }
        long len = 0;
        try { len = new FileInfo(fullPath).Length; } catch { }
        if (len > 1536L * 1024 * 1024 && !lower.Contains("bgm") && !lower.Contains("sound") && !lower.Contains("music") && !lower.Contains("audio"))
            return true;
        return false;
    }

    private static int ClassifyTrack(string entryPath, string archiveName, string relDir)
    {
        if (IsMoonstoneAudioFolder(relDir, "v"))
            return 1;
        if (IsMoonstoneAudioFolder(relDir, "e"))
            return 2;
        string combined = ("/" + relDir + "/" + archiveName + "/" + entryPath + "/").Replace('\\', '/').ToLowerInvariant();
        if (HasMusicHint(entryPath, archiveName, relDir))
            return 0;
        if (combined.Contains("/voice/") || combined.Contains("/voices/") || combined.Contains("/koe/") ||
            combined.Contains("/bgv/") || combined.Contains("/pcm_") || combined.Contains("/vo_") ||
            combined.Contains("/cv_") || combined.Contains("/voice.") || combined.Contains("/koe.") ||
            combined.Contains("/talk/") || combined.Contains("/serif/") || combined.Contains("/sysvo/"))
            return 1;
        if (combined.Contains("/se/") || combined.Contains("/lse/") || combined.Contains("/sfx/") ||
            combined.Contains("/sysse/") || combined.Contains("/se.") || combined.Contains("/effect/") ||
            combined.Contains("/wav/"))
            return 2;

        string fn = Path.GetFileNameWithoutExtension(entryPath).ToLowerInvariant();
        if (fn.Contains("bgv") || Regex.IsMatch(fn, @"^[a-z]{1,4}\d{4,}$") || Regex.IsMatch(fn, @"^(vo|cv|koe|bgv)[_-]?\d+"))
            return 1;
        if (Regex.IsMatch(fn, @"^(se|sfx|hse|sysse)[_-]?\d+"))
            return 2;

        return 0;
    }

    private static bool HasMusicHint(string entryPath, string archiveName, string relDir)
    {
        if (IsMoonstoneAudioFolder(relDir, "m"))
            return true;
        string combined = ("/" + relDir + "/" + archiveName + "/" + entryPath + "/").Replace('\\', '/').ToLowerInvariant();
        return combined.Contains("/bgm") || combined.Contains("bgm/") || combined.Contains("bgm.") ||
               combined.Contains("/music") || combined.Contains("music/") || combined.Contains("music.") ||
               combined.Contains("soundtrack") || combined.Contains("/ost/") ||
               combined.Contains("/song") || combined.Contains("/vocal");
    }

    private static void AddTrack(
        List<TrackDto> tracks,
        HashSet<string> seen,
        string entryPath,
        string relDir,
        string container,
        string archiveName,
        int kind,
        double dur,
        string archivePath,
        string rawEntryPath,
        string filePath,
        long offset,
        long storedLen,
        long unpackedLen,
        TrackTags tags = default)
    {
        string uniqueKey = $"{archivePath}|{rawEntryPath}|{filePath}";
        if (!seen.Add(uniqueKey)) return;

        string fileName = Path.GetFileName(entryPath.Replace('\\', '/'));
        string title = tags.Title ?? Path.GetFileNameWithoutExtension(fileName);
        string id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(uniqueKey)))[..20].ToLowerInvariant();

        tracks.Add(new TrackDto(
            id, title, fileName, relDir, container, archiveName, kind, Math.Round(dur, 2),
            archivePath, rawEntryPath, filePath, offset, storedLen, unpackedLen, tags.Title is null ? null : "tag", tags.Artist
        ));
    }

    private static byte[] ReadFileSlice(string path, long offset, long length)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        fs.Seek(offset, SeekOrigin.Begin);
        byte[] buf = new byte[length];
        fs.ReadExactly(buf);
        return buf;
    }

    private static string? FindRpgMakerRoot(string dir)
    {
        var cur = new DirectoryInfo(dir);
        for (int i = 0; i < 4 && cur != null; i++)
        {
            if (File.Exists(Path.Combine(cur.FullName, "www", "data", "System.json")) ||
                File.Exists(Path.Combine(cur.FullName, "data", "System.json")))
                return cur.FullName;
            cur = cur.Parent;
        }
        return null;
    }

    private static string NaturalKey(string s)
    {
        return NaturalNumRegex.Replace(s, m => m.Value.PadLeft(8, '0'));
    }

    private static void WriteScanResult(string outJsonPath, ScanResultDto dto)
    {
        var dir = Path.GetDirectoryName(outJsonPath);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        File.WriteAllText(outJsonPath, JsonSerializer.Serialize(dto, new JsonSerializerOptions { WriteIndented = false }), new UTF8Encoding(false));
    }
}
