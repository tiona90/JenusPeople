using Domain.Interfaces;

namespace WorkTrack.Tests.Assistant.Claude;

/// <summary>Plays back scripted turns (the last repeats if <c>Repeat</c>) and records every request.</summary>
internal sealed class FakeAssistantModel : IAssistantModel
{
    private readonly Queue<ModelTurn> _turns;
    private readonly ModelTurn? _repeat;
    public List<ModelRequest> Requests { get; } = new();

    public FakeAssistantModel(params ModelTurn[] turns) => _turns = new Queue<ModelTurn>(turns);
    public FakeAssistantModel(ModelTurn repeatForever) { _turns = new(); _repeat = repeatForever; }

    public bool IsConfigured => true;

    public Task<ModelTurn> CompleteAsync(ModelRequest request, CancellationToken ct)
    {
        Requests.Add(request);
        return Task.FromResult(_turns.Count > 0 ? _turns.Dequeue() : _repeat ?? throw new InvalidOperationException("Script exhausted"));
    }

    public static ModelTurn Text(string text) => new(text, Array.Empty<ModelToolCall>(), false, new object());
    public static ModelTurn Call(string id, string name, string args = "{}") =>
        new(null, new[] { new ModelToolCall(id, name, args) }, false, new object());
}

internal sealed class WaitingModel : IAssistantModel
{
    public bool IsConfigured => true;
    public async Task<ModelTurn> CompleteAsync(ModelRequest request, CancellationToken ct)
    {
        await Task.Delay(Timeout.Infinite, ct);
        throw new InvalidOperationException();
    }
}
