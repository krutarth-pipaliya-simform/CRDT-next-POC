// A dependency-free mail sink, for e2e only. It accepts any message over SMTP,
// delivers it nowhere, and keeps it in memory for the specs to read:
//   GET /mail?to=<address>   that person's messages, oldest first:
//                            [{ to, subject, body }], with the body decoded
//
//   node e2e/fixtures/mail-server.mjs
//   (ports via MAIL_FIXTURE_SMTP_PORT and MAIL_FIXTURE_INBOX_PORT)

import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer } from "node:net";

const SMTP_PORT = Number(process.env.MAIL_FIXTURE_SMTP_PORT ?? 4105);
const INBOX_PORT = Number(process.env.MAIL_FIXTURE_INBOX_PORT ?? 4106);

const messages = [];

function decodeBody(body, encoding) {
    if (encoding === "base64") {
        return Buffer.from(body, "base64").toString("utf8");
    }
    if (encoding === "quoted-printable") {
        const bytes = body
            .replaceAll("=\r\n", "")
            .replace(/=([0-9A-F]{2})/gi, (_, hex) =>
                String.fromCharCode(parseInt(hex, 16)),
            );
        return Buffer.from(bytes, "latin1").toString("utf8");
    }
    return body;
}

/** The app sends one-part messages, so one body is all there is to read. */
function readMessage(to, source) {
    const split = source.indexOf("\r\n\r\n");
    // A long header continues on lines that start with a space.
    const head = source.slice(0, split).replace(/\r\n[ \t]+/g, " ");
    const header = (name) =>
        new RegExp(`^${name}: *(.*)$`, "im").exec(head)?.[1].trim() ?? "";
    return {
        to,
        subject: header("Subject"),
        body: decodeBody(
            source.slice(split + 4),
            header("Content-Transfer-Encoding").toLowerCase(),
        ),
    };
}

const smtp = createTcpServer((socket) => {
    let buffer = "";
    let recipients = [];
    let readingMessage = false;
    const reply = (line) => socket.write(`${line}\r\n`);

    function handleCommand(line) {
        const command = line.slice(0, 4).toUpperCase();
        if (command === "EHLO") return reply("250-sink\r\n250 AUTH PLAIN");
        if (command === "AUTH") return reply("235 OK");
        if (command === "RCPT") {
            recipients.push(/<(.*?)>/.exec(line)?.[1] ?? "");
            return reply("250 OK");
        }
        if (command === "DATA") {
            readingMessage = true;
            return reply("354 Go on");
        }
        if (command === "QUIT") {
            reply("221 Bye");
            return socket.end();
        }
        return reply("250 OK");
    }

    // latin1 keeps every byte as it came until the body is decoded.
    socket.setEncoding("latin1");
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk) => {
        buffer += chunk;
        for (;;) {
            const mark = readingMessage ? "\r\n.\r\n" : "\r\n";
            const end = buffer.indexOf(mark);
            if (end === -1) return;
            const part = buffer.slice(0, end);
            buffer = buffer.slice(end + mark.length);
            if (!readingMessage) {
                handleCommand(part);
                continue;
            }
            // SMTP doubles a dot that starts a line.
            const source = part.replaceAll("\r\n..", "\r\n.");
            for (const to of recipients) messages.push(readMessage(to, source));
            recipients = [];
            readingMessage = false;
            reply("250 Kept");
        }
    });
    reply("220 sink");
});

const inbox = createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const to = url.searchParams.get("to");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(messages.filter((mail) => mail.to === to)));
});

// The inbox opens last: Playwright waits for it, and then both are ready.
smtp.listen(SMTP_PORT, "127.0.0.1", () => {
    inbox.listen(INBOX_PORT, "127.0.0.1", () => {
        console.log(`Mail sink: SMTP on ${SMTP_PORT}, inbox on ${INBOX_PORT}`);
    });
});
