import { Bot, GrammyError } from 'grammy';

type SendMessageParams = {
  phone: string;
  apikey: string;
  text: string;
}

export const sendMessage = async ({ phone, apikey, text }: SendMessageParams) => {
  const queryString = new URLSearchParams({
    phone,
    text,
    apikey,
  }).toString();

  const res = await fetch(`https://api.callmebot.com/whatsapp.php?${queryString}`);
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`callmebot respondió ${res.status}: ${body}`);
  }
  console.log(`Mensaje enviado: ${body}`);
}

type SendMessageTelegramParams = {
  token: string;
  chatId: string;
  text: string;
  now?: Date;
}

const ARGENTINA_TIME_ZONE = 'America/Argentina/Buenos_Aires';
const QUIET_HOURS_START = 21;
const QUIET_HOURS_END = 11;

export const isQuietHoursArgentina = (now: Date = new Date()): boolean => {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: ARGENTINA_TIME_ZONE,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now),
  );
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
};

type AbortSignalLike = Pick<AbortSignal, 'aborted' | 'addEventListener'>;

// grammy usa el polyfill abort-controller para su signal; Node 24 exige una instancia nativa de AbortSignal en globalThis.fetch
const fetchWithNativeAbortSignal: typeof fetch = (input, init) => {
  const signal: AbortSignalLike | null | undefined = init?.signal;
  if (!signal || signal instanceof globalThis.AbortSignal) {
    return globalThis.fetch(input, init);
  }

  const controller = new globalThis.AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) {
    controller.abort();
  } else {
    signal.addEventListener('abort', abort, { once: true });
  }

  return globalThis.fetch(input, { ...init, signal: controller.signal });
};

export const sendMessageTelegram = async ({ token, chatId, text, now = new Date() }: SendMessageTelegramParams) => {
  const bot = new Bot(token, {
    client: {
      fetch: fetchWithNativeAbortSignal,
    },
  });
  const disableNotification = isQuietHoursArgentina(now);

  try {
    const message = await bot.api.sendMessage(chatId, text, {
      parse_mode: 'Markdown',
      disable_notification: disableNotification,
    });
    console.log(`Mensaje enviado a Telegram (message_id ${message.message_id})`);
  } catch (error) {
    if (error instanceof GrammyError && error.error_code === 400 && error.description.includes("can't parse entities")) {
      console.warn(`Aviso: Telegram rechazó parse_mode 'Markdown' (${error.description}). Reenviando mensaje como texto plano...`);
      const fallbackMessage = await bot.api.sendMessage(chatId, text, {
        disable_notification: disableNotification,
      });
      console.log(`Mensaje enviado a Telegram en texto plano (message_id ${fallbackMessage.message_id})`);
      return;
    }
    throw error;
  }
};
