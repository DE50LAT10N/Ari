import {
  characterEmotions,
  isCharacterEmotion,
  type CharacterEmotion,
} from "../types/character";

// Providers sometimes emit these near-synonyms despite the requested palette.
// Map them to existing sprites rather than leaking markup or retrying the turn.
const emotionAliases: Record<string, CharacterEmotion> = {
  nostalgic: "pensive",
  relaxed: "calm",
  skeptical: "pensive",
  warm: "empathetic",
};
const emotionPattern = [...characterEmotions, ...Object.keys(emotionAliases)].join("|");

const LEADING_EMOTION_LINE = new RegExp(
  `^\\s*(?:` +
    `<emotion>\\s*(?:${emotionPattern})\\s*</emotion>` +
    `|<(?:${emotionPattern})\\s*>` +
    `|emotion\\s*[:\\-]?\\s*(?:${emotionPattern})\\b` +
    `|(?:${emotionPattern})(?=\\s*(?:\\r?\\n|$))` +
    `)\\s*(?:\\r?\\n)?`,
  "i",
);

const SAME_LINE_PLAIN = new RegExp(
  `^\\s*emotion\\s*[:\\-]?\\s*(?:${emotionPattern})\\b\\s+`,
  "i",
);

const PARTIAL_EMOTION_PREFIX = /^\s*(?:<emotion>[^\n]*|emotion\s*[:\-]?\s*\w*)\s*$/i;

const PARSE_LEADING = new RegExp(
  `^\\s*(?:` +
    `<emotion>\\s*(${emotionPattern})` +
    `|<(${emotionPattern})\\s*>` +
    `|emotion\\s*[:\\-]?\\s*(${emotionPattern})\\b` +
    `|(${emotionPattern})(?=\\s*(?:\\r?\\n|$))` +
    `)`,
  "i",
);

function normalizeEmotion(value?: string): CharacterEmotion | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return null;
  return isCharacterEmotion(normalized) ? normalized : emotionAliases[normalized] ?? null;
}

function stripReasoningMarkup(content: string): string {
  return content
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "")
    .replace(/^\s*<\/think>\s*/i, "");
}

export function parseEmotionFromContent(
  content: string,
): CharacterEmotion | null {
  content = stripReasoningMarkup(content);
  const leading = content.match(PARSE_LEADING);
  const fromLeading = normalizeEmotion(
    leading?.[1] ?? leading?.[2] ?? leading?.[3] ?? leading?.[4],
  );
  if (fromLeading) {
    return fromLeading;
  }

  const wrapped = content.match(
    new RegExp(`<emotion>\\s*(${emotionPattern})\\s*</emotion>`, "i"),
  );
  return normalizeEmotion(wrapped?.[1]);
}

export function stripEmotionMarkup(content: string): string {
  let text = stripReasoningMarkup(content);

  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(LEADING_EMOTION_LINE, "");
    text = text.replace(SAME_LINE_PLAIN, "");
  }

  if (PARTIAL_EMOTION_PREFIX.test(text)) {
    return "";
  }

  return text
    // Unknown single-line emotion headers should not leak into the chat even
    // when the correction model keeps inventing labels outside the palette.
    .replace(/^\s*<[a-z_]{2,24}>\s*\r?\n/iu, "")
    .replace(/<emotion>[\s\S]*?<\/emotion>/gi, "")
    .replace(/<\/?emotion\s*>/gi, "")
    .replace(new RegExp(`<\\/?(?:${emotionPattern})\\s*>`, "gi"), "")
    .trimStart();
}
