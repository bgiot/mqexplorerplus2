// Runs the parser of v1 over ../cases.json. The few classes it uses from the rest of v1 are replaced here.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Dotc.MQExplorerPlus.Core.Models.Parser;
using Dotc.MQExplorerPlus.Core.Models.Parser.Configuration;

namespace Dotc.Common
{
    public class ObservableObject : INotifyPropertyChanged
    {
        public event PropertyChangedEventHandler PropertyChanged { add { } remove { } }
        protected bool SetPropertyAndNotify<T>(ref T field, T value) { field = value; return true; }
    }
}

namespace Dotc.MQExplorerPlus.Core
{
    public class MQExplorerPlusException : Exception
    {
        public MQExplorerPlusException() { }
        public MQExplorerPlusException(string message) : base(message) { }
        public MQExplorerPlusException(string message, Exception inner) : base(message, inner) { }
        protected MQExplorerPlusException(SerializationInfo info, StreamingContext context) { }
    }
}

namespace Dotc.MQExplorerPlus.Core.Services
{
    public class FileType { public FileType(string description, string extension) { } }
}

internal static class Program
{
    private static JsonArray Nodes(IEnumerable<ParsingResultNode> nodes) => new(nodes.Select(n => (JsonNode)new JsonObject
    {
        ["type"] = n.NodeType.ToString(), ["label"] = n.Label, ["id"] = n.Id, ["start"] = n.Start, ["length"] = n.Length,
        ["value"] = n.Value, ["error"] = n.HasError, ["children"] = Nodes(n.Children),
    }).ToArray());

    private static JsonObject Run(string definition, string message)
    {
        try
        {
            // A new engine each time: v1 kept values of the message before.
            var engine = new ParserEngine { Configuration = ParserConfiguration.LoadFromString(definition) };
            try
            {
                var ok = engine.ParseMessage(message);
                return new JsonObject { ["ok"] = ok, ["unparsed"] = engine.Result.UnparsedData, ["nodes"] = Nodes(engine.Result.Nodes) };
            }
            catch (Exception e) { return new JsonObject { ["crash"] = e.GetType().Name }; }
        }
        catch (Exception e) { return new JsonObject { ["refused"] = e.GetType().Name + ": " + e.Message.Trim() }; }
    }

    private static void Main(string[] args)
    {
        var results = new JsonObject();
        foreach (var c in JsonNode.Parse(File.ReadAllText(args[0])).AsArray())
            results[(string)c["name"]] = new JsonArray(c["messages"].AsArray().Select(m => (JsonNode)Run((string)c["definition"], (string)m)).ToArray());
        File.WriteAllText(args[1], results.ToJsonString(new JsonSerializerOptions { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }) + "\n");
    }
}
