using Application.Core;
using Domain.Interfaces;
using MediatR;

namespace Application.Assistant;

public class GetAssistantStatus
{
    public class Query : IRequest<Result<AssistantStatusDto>> { }

    public class Handler(IAssistantModel model) : IRequestHandler<Query, Result<AssistantStatusDto>>
    {
        public Task<Result<AssistantStatusDto>> Handle(Query request, CancellationToken cancellationToken) =>
            Task.FromResult(Result<AssistantStatusDto>.Success(new AssistantStatusDto(model.IsConfigured)));
    }
}
