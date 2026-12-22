using System.Text.Json;
using Domain.Interfaces;

namespace Application.Assistant.Claude;

public interface IAssistantTool
{
    ModelTool Definition { get; }

    /// <summary>The roles the model is offered this tool for; HR alone unless it says otherwise.</summary>
    IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrOnly;
    Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct);
}

/// <summary>Adapts one of the keyword intents as a model tool, so the model and the matcher cannot disagree.</summary>
public sealed class IntentTool : IAssistantTool
{
    private const string PersonSchema =
        """{"type":"object","properties":{"person":{"type":"string","description":"The person's name"}},"required":["person"]}""";
    private const string NoArgumentsSchema = """{"type":"object","properties":{}}""";

    private readonly IAssistantIntent _intent;

    public IntentTool(IAssistantIntent intent)
    {
        _intent = intent;
        Definition = new ModelTool(
            intent.Definition.Id.Replace('-', '_'),
            intent.Definition.Description,
            intent.Definition.TakesPersonName ? PersonSchema : NoArgumentsSchema);
    }

    public ModelTool Definition { get; }

    public IReadOnlyList<AssistantRole> Roles => _intent.Roles;

    public Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        string? person = null;
        if (_intent.Definition.TakesPersonName)
        {
            if (arguments.ValueKind != JsonValueKind.Object
                || !arguments.TryGetProperty("person", out var p)
                || p.ValueKind != JsonValueKind.String
                || string.IsNullOrWhiteSpace(p.GetString()))
                throw new ArgumentException("The 'person' argument is required.");
            person = p.GetString()!.Trim();
        }
        return _intent.RunAsync(caller, person, ct);
    }
}
