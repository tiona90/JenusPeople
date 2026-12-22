using Application.Assistant.Claude;
using Application.Core;
using Domain.Interfaces;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Persistence;

namespace Application.Assistant;

public class AskAssistant
{
    public const int MaxMessageLength = 500;
    public const int MaxHistoryTurns = 10;
    public const int MaxHistoryTextLength = 500;

    public class Query : IRequest<Result<AssistantAnswer>>
    {
        public string Message { get; set; } = string.Empty;
        public string RequestingUserId { get; set; } = string.Empty;

        /// <summary>Which assistant is asking. The controller sets it from the signed-in roles; never from the body.</summary>
        public AssistantRole Role { get; set; } = AssistantRole.Hr;

        /// <summary>Earlier turns of the conversation, oldest first. Only the Claude path reads it.</summary>
        public List<HistoryTurnDto> History { get; set; } = [];

        /// <summary>Test seam for the clock; the controller leaves it null.</summary>
        public DateTime? NowUtc { get; set; }
    }

    public class Validator : AbstractValidator<Query>
    {
        public Validator()
        {
            RuleFor(x => x.Message)
                .Must(m => !string.IsNullOrWhiteSpace(m)).WithMessage("Message is required.")
                .Must(m => (m ?? string.Empty).Trim().Length <= MaxMessageLength)
                .WithMessage($"Message must be at most {MaxMessageLength} characters.");

            RuleFor(x => x.History)
                .Must(h => h is null || h.Count <= MaxHistoryTurns)
                .WithMessage($"History must be at most {MaxHistoryTurns} turns.");
            RuleForEach(x => x.History).ChildRules(turn =>
            {
                turn.RuleFor(t => t.Role)
                    .Must(r => string.Equals(r, "user", StringComparison.OrdinalIgnoreCase)
                               || string.Equals(r, "assistant", StringComparison.OrdinalIgnoreCase))
                    .WithMessage("History roles must be 'user' or 'assistant'.");
                turn.RuleFor(t => t.Text)
                    .Must(t => (t ?? string.Empty).Length <= MaxHistoryTextLength)
                    .WithMessage($"A history turn must be at most {MaxHistoryTextLength} characters.");
            }).When(x => x.History is not null);
        }
    }

    public class Handler(
        AppDbContext context,
        IEnumerable<IAssistantIntent> intents,
        ClaudeAssistant claude,
        IAssistantModel model,
        ILogger<Handler> logger)
        : IRequestHandler<Query, Result<AssistantAnswer>>
    {
        public async Task<Result<AssistantAnswer>> Handle(Query request, CancellationToken cancellationToken)
        {
            // Only what this role may use: the matcher, the chips and the capability list all read this.
            var all = intents.Where(i => i.Roles.Contains(request.Role)).ToList();
            var suggestions = all.Select(i => i.Definition.Suggestion).ToList();

            var profileId = await context.EmployeeProfiles
                .Where(p => p.UserId == request.RequestingUserId)
                .Select(p => p.Id)
                .FirstOrDefaultAsync(cancellationToken);

            var caller = new AssistantCaller(request.RequestingUserId, profileId, request.NowUtc ?? DateTime.UtcNow, request.Role);
            var message = request.Message.Trim();

            if (model.IsConfigured)
            {
                try
                {
                    var claudeAnswer = await claude.AnswerAsync(caller, message, Sanitise(request.History), cancellationToken);
                    if (claudeAnswer is not null)
                        return Result<AssistantAnswer>.Success(claudeAnswer with { Suggestions = suggestions });
                }
                catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
                {
                    // Never the message text, the key, or the exception message (it can echo either).
                    logger.LogWarning("The assistant model failed ({ExceptionType}); answering with keywords. Question length {Length}.",
                        ex.GetType().Name, message.Length);
                }
            }

            var match = IntentMatcher.Match(message, all.Select(i => i.Definition).ToList());
            if (match is null)
                return Result<AssistantAnswer>.Success(new AssistantAnswer(
                    "unknown", "I can't answer that yet. I can tell you:", [], suggestions));

            var intent = all.First(i => i.Definition.Id == match.IntentId);
            var answer = await intent.RunAsync(caller, match.Argument, cancellationToken);

            return Result<AssistantAnswer>.Success(answer with { Suggestions = suggestions });
        }
    
        private static List<HistoryTurn> Sanitise(List<HistoryTurnDto>? history)
        {
            var turns = (history ?? [])
                .Where(t => t is not null
                            && (string.Equals(t.Role, "user", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(t.Role, "assistant", StringComparison.OrdinalIgnoreCase)))
                // A blank turn is a 400 from the Messages API ("text content blocks must be non-empty").
                .Where(t => !string.IsNullOrWhiteSpace(t.Text))
                .Select(t =>
                {
                    var text = t.Text ?? string.Empty;
                    if (text.Length > MaxHistoryTextLength) text = text[..MaxHistoryTextLength];
                    return new HistoryTurn(t.Role.ToLowerInvariant(), text);
                })
                .TakeLast(MaxHistoryTurns)
                .ToList();
            while (turns.Count > 0 && turns[0].Role == "assistant") turns.RemoveAt(0);
            return turns;
        }
    }
}
