using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Mime;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.ImdbHeatmap.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;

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

    // Identifies the build, so it changes whenever an embedded file does
    private static readonly EntityTagHeaderValue _buildTag = new($"\"{typeof(Plugin).Module.ModuleVersionId:N}\"");

    private static readonly Lazy<SortedDictionary<string, string>> _languages = new(ReadLanguages);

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
    public ActionResult GetClientScript() => CachedFile(ReadResource("script.js"), "application/javascript");

    /// <summary>
    /// Serves the stylesheet for IMDb Heatmap &amp; Chart.
    /// </summary>
    /// <returns>CSS stylesheet file content.</returns>
    [HttpGet("style.css")]
    [Produces("text/css")]
    public ActionResult GetStylesheet() => CachedFile(ReadResources(_stylesheets), "text/css");

    /// <summary>
    /// Gets current plugin configuration.
    /// </summary>
    /// <returns>The plugin configuration instance.</returns>
    [HttpGet("Config")]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<PluginConfiguration> GetConfig() => Ok(GetConfiguration());

    /// <summary>
    /// Gets the available languages, which are the files in the Localization folder.
    /// </summary>
    /// <returns>The language names by code (e.g., 'en').</returns>
    [HttpGet("Languages")]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<IDictionary<string, string>> GetLanguages() => Ok(_languages.Value);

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

    /// <summary>
    /// Lets the browser keep the file but check it on each use: its URL is the same for every plugin version.
    /// </summary>
    private FileContentResult CachedFile(string content, string contentType)
    {
        Response.Headers.CacheControl = "no-cache";
        return File(Encoding.UTF8.GetBytes(content), $"{contentType}; charset=utf-8", lastModified: null, _buildTag);
    }

    private static PluginConfiguration GetConfiguration() => Plugin.Instance?.Configuration ?? new PluginConfiguration();

    /// <summary>
    /// Gets the translations file for a language code, ignoring its region: 'fr-CA' uses 'fr'.
    /// </summary>
    private static string LocalizationResource(string languageCode) =>
        $"Localization.{languageCode.Split('-', '_')[0].ToLowerInvariant()}.json";

    private static SortedDictionary<string, string> ReadLanguages()
    {
        var prefix = $"{typeof(Plugin).Namespace}.Localization.";
        var languages = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var resource in typeof(Plugin).Assembly.GetManifestResourceNames().Where(name => name.StartsWith(prefix, StringComparison.Ordinal)))
        {
            var code = Path.GetFileNameWithoutExtension(resource[prefix.Length..]);
            using var translations = JsonDocument.Parse(ReadResource(LocalizationResource(code)));
            languages[code] = translations.RootElement.GetProperty("LanguageName").GetString() ?? code;
        }

        return languages;
    }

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
