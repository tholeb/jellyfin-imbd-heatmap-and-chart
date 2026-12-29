using System;
using System.IO;
using System.Linq;
using System.Net.Mime;
using Jellyfin.Plugin.ImdbHeatmap.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.ImdbHeatmap.Controllers;

/// <summary>
/// API Controller for IMDb Heatmap &amp; Chart resources and configuration.
/// </summary>
[ApiController]
[Route("ImdbHeatmap")]
[AllowAnonymous]
public class ImdbHeatmapController : ControllerBase
{
    private const string AutoLanguage = "auto";
    private const string DefaultLanguage = "en";

    // Order matters: core.js defines what the other scripts build upon, and app.js starts everything.
    private static readonly string[] _scripts =
    [
        "Configuration.Common.core.js",
        "Configuration.Common.data.js",
        "Configuration.Common.popover.js",
        "Configuration.Heatmap.heatmap.js",
        "Configuration.Chart.chart.js",
        "Configuration.Common.app.js"
    ];

    private static readonly string[] _stylesheets =
    [
        "Configuration.Common.common.css",
        "Configuration.Heatmap.heatmap.css",
        "Configuration.Chart.chart.css"
    ];

    /// <summary>
    /// Serves the client-side JavaScript for embedding IMDb Heatmap &amp; Chart into Jellyfin Web.
    /// </summary>
    /// <returns>JavaScript file content.</returns>
    [HttpGet("script.js")]
    [Produces("application/javascript")]
    public ActionResult GetClientScript() => Content(ReadResources(_scripts), "application/javascript");

    /// <summary>
    /// Serves the stylesheet for IMDb Heatmap &amp; Chart.
    /// </summary>
    /// <returns>CSS stylesheet file content.</returns>
    [HttpGet("style.css")]
    [Produces("text/css")]
    public ActionResult GetStylesheet() => Content(ReadResources(_stylesheets), "text/css");

    /// <summary>
    /// Gets current plugin configuration.
    /// </summary>
    /// <returns>The plugin configuration instance.</returns>
    [HttpGet("Config")]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<PluginConfiguration> GetConfig() => Ok(GetConfiguration());

    /// <summary>
    /// Gets translations dictionary for requested language code (e.g., 'en', 'fr-CA').
    /// </summary>
    /// <param name="lang">Optional requested language code. Defaults to the configured language.</param>
    /// <returns>JSON object with localization key-values, in English when the language is not supported.</returns>
    [HttpGet("Translations")]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult GetTranslations([FromQuery] string? lang)
    {
        var language = string.IsNullOrWhiteSpace(lang) || lang.Equals(AutoLanguage, StringComparison.OrdinalIgnoreCase)
            ? GetConfiguration().Language
            : lang;

        return Content(
            TryReadResource(LocalizationResource(language)) ?? ReadResource(LocalizationResource(DefaultLanguage)),
            MediaTypeNames.Application.Json);
    }

    private static PluginConfiguration GetConfiguration() => Plugin.Instance?.Configuration ?? new PluginConfiguration();

    /// <summary>
    /// Gets the translations file for a language code, ignoring its region: 'fr-CA' uses 'fr'.
    /// </summary>
    private static string LocalizationResource(string languageCode) =>
        $"Localization.{languageCode.Split('-', '_')[0].ToLowerInvariant()}.json";

    private static string ReadResources(string[] names) => string.Join('\n', names.Select(ReadResource));

    private static string ReadResource(string name) =>
        TryReadResource(name) ?? throw new FileNotFoundException("Embedded resource not found.", name);

    private static string? TryReadResource(string name)
    {
        using var stream = typeof(Plugin).Assembly.GetManifestResourceStream($"{typeof(Plugin).Namespace}.{name}");
        if (stream is null)
        {
            return null;
        }

        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
