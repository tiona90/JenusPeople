using Application.Core;
using MediatR;

namespace Application.Assistant;

public class GetAssistantSuggestions
{
    public class Query : IRequest<Result<List<string>>> { }

    public class Handler(IEnumerable<IAssistantIntent> intents) : IRequestHandler<Query, Result<List<string>>>
    {
        public Task<Result<List<string>>> Handle(Query request, CancellationToken cancellationToken) =>
            Task.FromResult(Result<List<string>>.Success(intents.Select(i => i.Definition.Suggestion).ToList()));
    }
}
