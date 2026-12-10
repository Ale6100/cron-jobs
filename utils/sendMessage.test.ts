import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { jsonResponse, mockFetch, silenceConsole } from "../test-helpers/mockFetch.js";
import { isQuietHoursArgentina, sendMessageTelegram } from "./sendMessage.js";

interface TelegramRequestBody {
  chat_id?: string;
  text?: string;
  parse_mode?: string;
  disable_notification?: boolean;
}

const DAYTIME_ART = new Date("2026-12-10T15:00:00Z"); // 12:00 ART
const QUIET_HOURS_ART = new Date("2026-12-11T05:20:00Z"); // 02:20 ART

describe("isQuietHoursArgentina", () => {
  const cases: { label: string; date: Date; expected: boolean }[] = [
    { label: "20:59 ART es horario con notificación", date: new Date("2026-12-10T23:59:00Z"), expected: false },
    { label: "21:00 ART inicia la franja silenciosa", date: new Date("2026-12-11T00:00:00Z"), expected: true },
    { label: "00:00 ART está en franja silenciosa", date: new Date("2026-12-11T03:00:00Z"), expected: true },
    { label: "02:20 ART está en franja silenciosa", date: QUIET_HOURS_ART, expected: true },
    { label: "10:59 ART sigue en franja silenciosa", date: new Date("2026-12-11T13:59:00Z"), expected: true },
    { label: "11:00 ART vuelve al horario con notificación", date: new Date("2026-12-11T14:00:00Z"), expected: false },
  ];

  for (const { label, date, expected } of cases) {
    it(label, () => {
      assert.equal(isQuietHoursArgentina(date), expected);
    });
  }
});

describe("sendMessageTelegram", () => {
  silenceConsole();

  it("envía el mensaje a Telegram con formato Markdown", async () => {
    const requests: { url: string; body: TelegramRequestBody | null }[] = [];

    mockFetch(async (url, init) => {
      requests.push({ url, body: init?.body ? (JSON.parse(String(init.body)) as TelegramRequestBody) : null });
      return jsonResponse({ ok: true, result: { message_id: 101 } });
    });

    await sendMessageTelegram({
      token: "test-token",
      chatId: "12345",
      text: "*Hola*",
      now: DAYTIME_ART,
    });

    assert.equal(requests.length, 1);
    const req = requests[0]!;
    assert.match(req.url, /bottest-token\/sendMessage$/);
    assert.deepEqual(req.body, {
      chat_id: "12345",
      text: "*Hola*",
      parse_mode: "Markdown",
      disable_notification: false,
    });
  });

  it("si falla por parseo de entidades Markdown, reenvía en texto plano", async () => {
    const requests: { url: string; body: TelegramRequestBody | null }[] = [];

    mockFetch(async (url, init) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as TelegramRequestBody) : null;
      requests.push({ url, body });

      if (requests.length === 1) {
        return jsonResponse(
          {
            ok: false,
            error_code: 400,
            description: "Bad Request: can't parse entities: Can't find end of the entity starting at byte offset 581",
          },
          400
        );
      }

      return jsonResponse({ ok: true, result: { message_id: 102 } });
    });

    await sendMessageTelegram({
      token: "test-token",
      chatId: "12345",
      text: "Mensaje con _sin cerrar",
      now: DAYTIME_ART,
    });

    assert.equal(requests.length, 2);
    const firstReq = requests[0]!;
    const secondReq = requests[1]!;
    assert.equal(firstReq.body?.parse_mode, "Markdown");
    assert.equal(secondReq.body?.parse_mode, undefined);
    assert.equal(secondReq.body?.text, "Mensaje con _sin cerrar");
  });

  it("envía disable_notification en true entre las 21 y las 11 ART, incluso al reenviar en texto plano", async () => {
    const requests: { url: string; body: TelegramRequestBody | null }[] = [];

    mockFetch(async (url, init) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as TelegramRequestBody) : null;
      requests.push({ url, body });

      if (requests.length === 1) {
        return jsonResponse(
          {
            ok: false,
            error_code: 400,
            description: "Bad Request: can't parse entities: Can't find end of the entity starting at byte offset 10",
          },
          400
        );
      }

      return jsonResponse({ ok: true, result: { message_id: 104 } });
    });

    await sendMessageTelegram({
      token: "test-token",
      chatId: "12345",
      text: "Mensaje nocturno _sin cerrar",
      now: QUIET_HOURS_ART,
    });

    assert.equal(requests.length, 2);
    assert.equal(requests[0]?.body?.disable_notification, true);
    assert.equal(requests[1]?.body?.disable_notification, true);
  });

  it("si falla por otro error (ej: 401 Unauthorized), relanza el error sin reintentar", async () => {
    const requests: unknown[] = [];

    mockFetch(async (_url, init) => {
      requests.push(init?.body);
      return jsonResponse(
        {
          ok: false,
          error_code: 401,
          description: "Unauthorized",
        },
        401
      );
    });

    await assert.rejects(
      async () => {
        await sendMessageTelegram({
          token: "bad-token",
          chatId: "12345",
          text: "Hola",
          now: DAYTIME_ART,
        });
      },
      /401/
    );

    assert.equal(requests.length, 1);
  });

  it("envía a fetch un AbortSignal nativo compatible con Node 24", async () => {
    let receivedSignal: AbortSignal | null | undefined;

    mockFetch(async (_url, init) => {
      receivedSignal = init?.signal;
      return jsonResponse({ ok: true, result: { message_id: 103 } });
    });

    await sendMessageTelegram({
      token: "test-token",
      chatId: "12345",
      text: "Hola",
      now: DAYTIME_ART,
    });

    assert.ok(receivedSignal instanceof globalThis.AbortSignal);
  });
});
