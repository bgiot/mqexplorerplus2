// Runs the dump writer of v1 over ../messages.json, once per combination of options. The IBM classes it uses are
// replaced by the few members it reads.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using Dotc.MQ;
using Dotc.MQ.Websphere;

namespace IBM.WMQ
{
    public class MQMessageDescriptor
    {
        public int Version, Report, MsgType, Expiry, Feedback, Encoding, Ccsid, Priority, Persistence, BackoutCount, PutApplType, MsgSequenceNumber, Offset, MsgFlags, OriginalLength;
        public byte[] Format, MsgId, CorrelId, ReplyToQueue, ReplyToQueueMgr, UserID, AccountingToken, ApplIdentityData, PutApplName, PutDate, PutTime, ApplOriginData, GroupID;
    }

    public class MQMessage
    {
        public MQMessageDescriptor Md;
        public byte[] Body;
        public int DataLength => Body.Length;
        public byte[] ReadBytes(int count) => Body;
        public MQMessageDescriptor GetDescriptor() => Md;
    }
}

namespace Dotc.MQ
{
    public interface IMessage { }
}

internal static class Program
{
    private static void Main(string[] args)
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        var messages = new List<IBM.WMQ.MQMessage>();
        foreach (var m in JsonDocument.Parse(File.ReadAllText(args[0])).RootElement.EnumerateArray())
        {
            var md = m.GetProperty("md");
            int I(string name) => md.GetProperty(name).GetInt32();
            byte[] B(string name) => Convert.FromHexString(md.GetProperty(name).GetString());
            messages.Add(new IBM.WMQ.MQMessage
            {
                Body = Convert.FromHexString(m.GetProperty("body").GetString()),
                Md = new IBM.WMQ.MQMessageDescriptor
                {
                    Version = 2, Report = I("report"), MsgType = I("msgType"), Expiry = I("expiry"), Feedback = I("feedback"),
                    Encoding = I("encoding"), Ccsid = I("ccsid"), Format = B("format"), Priority = I("priority"), Persistence = I("persistence"),
                    MsgId = B("msgId"), CorrelId = B("correlId"), BackoutCount = I("backoutCount"), ReplyToQueue = B("replyToQ"),
                    ReplyToQueueMgr = B("replyToQMgr"), UserID = B("userId"), AccountingToken = B("accountingToken"),
                    ApplIdentityData = B("applIdentityData"), PutApplType = I("putApplType"), PutApplName = B("putApplName"),
                    PutDate = B("putDate"), PutTime = B("putTime"), ApplOriginData = B("applOriginData"), GroupID = B("groupId"),
                    MsgSequenceNumber = I("msgSeqNumber"), Offset = I("offset"), MsgFlags = I("msgFlags"), OriginalLength = I("originalLength"),
                },
            });
        }

        void Write(string name, DumpCreationSettings settings)
        {
            using var output = new StreamWriter(Path.Combine(args[1], name + ".qdump")) { NewLine = "\n" };
            var writer = new DumpWriter(output, settings, "QM1", "MQX.TMP.DUMP", CultureInfo.InvariantCulture, Encoding.UTF8, Encoding.GetEncoding(500));
            foreach (var m in messages) writer.WriteMessage(m);
        }

        // One letter per option that is on: index, descriptor, ASCII column, ASCII file, EBCDIC IDs to ASCII.
        for (var i = 0; i < 32; i++)
        {
            bool On(int bit) => (i & bit) != 0;
            if (On(16) && !On(2)) continue; // IDs are only in the descriptor
            var name = "options-" + (On(1) ? "i" : "") + (On(2) ? "d" : "") + (On(4) ? "c" : "") + (On(8) ? "a" : "") + (On(16) ? "e" : "");
            Write(name, new DumpCreationSettings
            {
                WriteHeader = false, WriteMessageIndex = On(1), WriteMessageDescriptor = On(2), AddAsciiColumn = On(4), AsciiFile = On(8), ConvertEBCDICHexStringToASCII = On(16),
            });
        }
        Write("header", new DumpCreationSettings());
    }
}
