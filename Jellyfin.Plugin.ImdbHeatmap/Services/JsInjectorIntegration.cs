using System;
using System.Linq;
using System.Reflection;
using System.Runtime.Loader;
using Microsoft.Extensions.Logging;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.ImdbHeatmap.Services;

/// <summary>
/// Integration with n00bcodr's Jellyfin.Plugin.JavaScriptInjector, which adds our loader script to Jellyfin Web.
/// The plugin is optional and has no public package, so it is only reached through reflection.
/// </summary>
internal static class JsInjectorIntegration
{
    private const string ScriptId = "3f8a9e7d-1c2b-4a5f-8e9d-0c1b2a3f4e5d-imdb-heatmap";

    /// <summary>
    /// Loads the client script, which takes care of its own stylesheet.
    /// </summary>
    private const string LoaderScript = """
        (() => {
            'use strict';

            if (document.getElementById('jf-imdb-heatmap-js')
                || document.querySelector('script[data-plugin="ImdbHeatmap"]')) {
                return;
            }

            const script = document.createElement('script');
            script.async = false;
            script.id = 'jf-imdb-heatmap-js';
            script.dataset.plugin = 'ImdbHeatmap';
            script.src = '../ImdbHeatmap/script.js';
            (document.head || document.documentElement).appendChild(script);
        })();
        """;

    private static readonly string[] _assemblyNames =
    [
        "Jellyfin.Plugin.JavaScriptInjector",
        "JSInjector"
    ];

    private static readonly string[] _registrarTypeNames =
    [
        "Jellyfin.Plugin.JavaScriptInjector.PluginInterface",
        "Jellyfin.Plugin.JSInjector.PluginInterface",
        "Jellyfin.Plugin.JavaScriptInjector.Services.JavaScriptRegistrationService",
        "Jellyfin.Plugin.JSInjector.Services.ScriptInjector"
    ];

    private static readonly string[] _registerMethodNames = ["RegisterScript", "AddScript"];

    /// <summary>
    /// Registers the loader script with JavaScript Injector, if it is installed.
    /// Failures are logged and never prevent the server from starting.
    /// </summary>
    /// <param name="logger">Logger instance.</param>
    public static void Register(ILogger logger)
    {
        try
        {
            var plugin = Plugin.Instance;
            if (plugin is null)
            {
                logger.LogWarning("[IMDb Heatmap] Plugin instance was not available for JavaScript Injector registration.");
                return;
            }

            var assembly = FindAssembly();
            if (assembly is null)
            {
                logger.LogInformation("[IMDb Heatmap] JavaScript Injector plugin is not installed.");
                return;
            }

            var registerScript = FindRegisterMethod(assembly);
            if (registerScript is null)
            {
                logger.LogWarning("[IMDb Heatmap] No script registration method was found in {Assembly}.", assembly.FullName);
                return;
            }

            var result = registerScript.Invoke(null, [BuildPayload(plugin)]);
            if (result is not true)
            {
                logger.LogWarning("[IMDb Heatmap] JavaScript Injector rejected the loader script registration. Result: {Result}", result);
                return;
            }

            logger.LogInformation("[IMDb Heatmap] Registered the loader script with {Assembly}.", assembly.FullName);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "[IMDb Heatmap] Failed to register with the JavaScript Injector plugin.");
        }
    }

    // Plugins are loaded in their own contexts, so all of them have to be searched.
    private static Assembly? FindAssembly() =>
        AssemblyLoadContext.All
            .SelectMany(context => context.Assemblies)
            .FirstOrDefault(assembly => _assemblyNames.Any(name =>
                assembly.FullName?.Contains(name, StringComparison.OrdinalIgnoreCase) == true));

    private static MethodInfo? FindRegisterMethod(Assembly assembly)
    {
        var registrar = _registrarTypeNames.Select(assembly.GetType).FirstOrDefault(type => type is not null);
        return _registerMethodNames.Select(name => registrar?.GetMethod(name)).FirstOrDefault(method => method is not null);
    }

    private static JObject BuildPayload(Plugin plugin) => new()
    {
        { "id", ScriptId },
        { "name", "IMDb Heatmap & Chart loader" },
        { "script", LoaderScript },
        { "enabled", true },
        { "requiresAuthentication", false },
        { "pluginId", plugin.Id.ToString() },
        { "pluginName", plugin.Name },
        { "pluginVersion", plugin.Version.ToString() }
    };
}
