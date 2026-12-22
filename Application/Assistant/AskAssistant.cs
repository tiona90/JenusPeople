using Application.Core;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant;

public class AskAssistant
{
    public const int MaxMessageLength = 500;

    public class Query : IRequest<Result<AssistantAnswer>>
    {
        public string Message { get; set; } = string.Empty;
        public string RequestingUserId { get; set; } = string.Empty;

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
        }
    }

    public class Handler(AppDbContext context, IEnumerable<IAssistantIntent> intents)
        : IRequestHandler<Query, Result<AssistantAnswer>>
    {
        public async Task<Result<AssistantAnswer>> Handle(Query request, CancellationToken cancellationToken)
        {
            var all = intents.ToList();
            var suggestions = all.Select(i => i.Definition.Suggestion).ToList();

            var match = IntentMatcher.Match(request.Message.Trim(), all.Select(i => i.Definition).ToList());
            if (match is null)
                return Result<AssistantAnswer>.Success(new AssistantAnswer(
                    "unknown", "I can't answer that yet. I can tell you:", [], suggestions));

            var profileId = await context.EmployeeProfiles
                .Where(p => p.UserId == request.RequestingUserId)
                .Select(p => p.Id)
                .FirstOrDefaultAsync(cancellationToken);

            var caller = new AssistantCaller(request.RequestingUserId, profileId, request.NowUtc ?? DateTime.UtcNow);
            var intent = all.First(i => i.Definition.Id == match.IntentId);
            var answer = await intent.RunAsync(caller, match.Argument, cancellationToken);

            return Result<AssistantAnswer>.Success(answer with { Suggestions = suggestions });
        }
    }
}
