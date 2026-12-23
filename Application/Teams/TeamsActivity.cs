using System.Text.Json;
using System.Text.Json.Serialization;

namespace Application.Teams;

/// <summary>
/// The parts of a Bot Framework activity the bot reads. Deserialized from the body
/// Teams posts to <c>/api/teams/messages</c>; everything else in it is ignored.
/// </summary>
public sealed class TeamsActivity
{
    [JsonPropertyName("type")] public string? Type { get; set; }
    [JsonPropertyName("id")] public string? Id { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("text")] public string? Text { get; set; }
    [JsonPropertyName("channelId")] public string? ChannelId { get; set; }
    [JsonPropertyName("serviceUrl")] public string? ServiceUrl { get; set; }
    [JsonPropertyName("from")] public TeamsChannelAccount? From { get; set; }
    [JsonPropertyName("recipient")] public TeamsChannelAccount? Recipient { get; set; }
    [JsonPropertyName("conversation")] public TeamsConversationAccount? Conversation { get; set; }
    [JsonPropertyName("channelData")] public TeamsChannelData? ChannelData { get; set; }
    [JsonPropertyName("membersAdded")] public List<TeamsChannelAccount>? MembersAdded { get; set; }

    /// <summary>For an Adaptive Card <c>Action.Execute</c>: <c>{ "action": { "verb": "…" } }</c>.</summary>
    [JsonPropertyName("value")] public JsonElement? Value { get; set; }

    /// <summary>The tenant, from wherever this activity carries it.</summary>
    public string? TenantId => Conversation?.TenantId ?? ChannelData?.Tenant?.Id;

    public bool IsPersonal => string.Equals(Conversation?.ConversationType, "personal", StringComparison.OrdinalIgnoreCase);
}

public sealed class TeamsChannelAccount
{
    [JsonPropertyName("id")] public string? Id { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("aadObjectId")] public string? AadObjectId { get; set; }
}

public sealed class TeamsConversationAccount
{
    [JsonPropertyName("id")] public string? Id { get; set; }
    [JsonPropertyName("conversationType")] public string? ConversationType { get; set; }
    [JsonPropertyName("tenantId")] public string? TenantId { get; set; }
}

public sealed class TeamsChannelData
{
    [JsonPropertyName("tenant")] public TeamsTenant? Tenant { get; set; }
}

public sealed class TeamsTenant
{
    [JsonPropertyName("id")] public string? Id { get; set; }
}
