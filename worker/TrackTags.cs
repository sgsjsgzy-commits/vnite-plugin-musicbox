using NAudio.Wave;

namespace MusicBoxWorker;

internal readonly record struct TrackTags(string? Title, string? Artist, double DurationSeconds)
{
    private static readonly HashSet<string> SupportedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".ogg", ".oga", ".opus", ".mp3", ".flac", ".wav", ".m4a", ".mp4", ".aac", ".wma", ".aif", ".aiff", ".ape", ".wv"
    };

    public static TrackTags Read(Stream stream, string fileName)
    {
        if (!stream.CanSeek || !SupportedExtensions.Contains(Path.GetExtension(fileName))) return default;
        long originalPosition = stream.Position;
        double seconds = 0;
        try
        {
            stream.Position = 0;
            if (Path.GetExtension(fileName).Equals(".mp3", StringComparison.OrdinalIgnoreCase))
                seconds = MeasureMp3(stream);
            stream.Position = 0;
            using var file = TagLib.File.Create(new ReadOnlyAudio(fileName, stream), TagLib.ReadStyle.None);
            string? title = Clean(file.Tag.Title);
            if (title is null ||
                title.Equals(Path.GetFileName(fileName), StringComparison.OrdinalIgnoreCase) ||
                title.Equals(Path.GetFileNameWithoutExtension(fileName), StringComparison.OrdinalIgnoreCase))
                return new TrackTags(null, null, seconds);

            return new TrackTags(title, Clean(file.Tag.FirstPerformer), seconds);
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            // A missing or damaged tag doesn't make the audio unplayable.
            return new TrackTags(null, null, seconds);
        }
        finally
        {
            stream.Position = originalPosition;
        }
    }

    // First-frame bitrate estimates can be badly wrong with VBR or an Info frame.
    private static double MeasureMp3(Stream stream)
    {
        Span<byte> header = stackalloc byte[10];
        stream.Position = 0;
        if (stream.ReadAtLeast(header, header.Length, false) == header.Length &&
            header[..3].SequenceEqual("ID3"u8))
        {
            int length = (header[6] & 127) << 21 | (header[7] & 127) << 14 |
                (header[8] & 127) << 7 | (header[9] & 127);
            int footer = header[3] == 4 && (header[5] & 0x10) != 0 ? 10 : 0;
            stream.Position = Math.Min(stream.Length, 10L + length + footer);
        }
        else stream.Position = 0;

        double seconds = 0;
        try
        {
            while (Mp3Frame.LoadFromStream(stream, readData: false) is { } frame)
                seconds += (double)frame.SampleCount / frame.SampleRate;
        }
        catch (EndOfStreamException) { }
        return seconds;
    }

    private static string? Clean(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        string trimmed = string.Concat(value.Select(c => char.IsControl(c) ? ' ' : c)).Trim();
        return trimmed.Length is > 0 and <= 180 ? trimmed : null;
    }

    private sealed class ReadOnlyAudio(string name, Stream stream) : TagLib.File.IFileAbstraction
    {
        public string Name => name;
        public Stream ReadStream => stream;
        public Stream WriteStream => throw new NotSupportedException();
        // The scanner owns and reuses this stream for probing duration.
        public void CloseStream(Stream _) { }
    }
}
