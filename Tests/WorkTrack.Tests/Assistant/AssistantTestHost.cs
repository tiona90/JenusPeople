using Application.Assistant;
using Application.Core;
using AutoMapper;
using MediatR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Persistence;

namespace WorkTrack.Tests.Assistant;

/// <summary>
/// A service provider wired the way the API wires the assistant: MediatR (so an
/// intent can call the existing queries), the mapper those queries need, and
/// every registered intent. <paramref name="configure"/> lets a test add a fake.
/// </summary>
internal static class AssistantTestHost
{
    public static IServiceProvider Create(AppDbContext db, Action<IServiceCollection>? configure = null)
    {
        var services = new ServiceCollection();
        services.AddSingleton(db);
        services.AddSingleton<ILoggerFactory>(NullLoggerFactory.Instance);
        services.AddSingleton<IMapper>(new MapperConfiguration(
            cfg => cfg.AddProfile<MappingProfiles>(), NullLoggerFactory.Instance).CreateMapper());
        services.AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<AskAssistant>());
        services.AddAssistantIntents();
        services.AddOptions();
        services.AddSingleton(typeof(ILogger<>), typeof(Logger<>));
        configure?.Invoke(services);
        return services.BuildServiceProvider();
    }

    public static async Task<AssistantAnswer> AskAsync(IServiceProvider sp, string userId, string message, DateTime nowUtc, AssistantRole role = AssistantRole.Hr)
    {
        var result = await sp.GetRequiredService<IMediator>().Send(new AskAssistant.Query
        {
            Message = message,
            RequestingUserId = userId,
            NowUtc = nowUtc,
            Role = role,
        });
        if (!result.IsSuccess) throw new InvalidOperationException(result.Error);
        return result.Value!;
    }
}
