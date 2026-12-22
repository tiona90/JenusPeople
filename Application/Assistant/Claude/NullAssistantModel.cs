using Domain.Interfaces;

namespace Application.Assistant.Claude;

/// <summary>The stand-in registered when no real model is: not configured, so the keyword matcher answers.</summary>
public sealed class NullAssistantModel : IAssistantModel
{
    public bool IsConfigured => false;

    public Task<ModelTurn> CompleteAsync(ModelRequest request, CancellationToken ct) =>
        throw new InvalidOperationException("No assistant model is configured.");
}
