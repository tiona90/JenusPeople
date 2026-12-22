using Application.Core;
using MediatR;

namespace Application.Assistant;

public class GetAssistantSuggestions
{
    public class Query : IRequest<Result<List<string>>>
    {
        public AssistantRole Role { get; set; } = AssistantRole.Hr;
    }

    public class Handler(IEnumerable<IAssistantIntent> intents) : IRequestHandler<Query, Result<List<string>>>
    {
        public Task<Result<List<string>>> Handle(Query request, CancellationToken cancellationToken) =>
            Task.FromResult(Result<List<string>>.Success(intents.Where(i => i.Roles.Contains(request.Role)).Select(i => i.Definition.Suggestion).ToList()));
    }
}
