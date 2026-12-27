import { z } from "zod";

/**
 * Conteúdo dos artigos em blocos estruturados (sem HTML livre): a interface
 * renderiza cada tipo com os componentes da MEGA e nada é injetado como HTML.
 *
 * Texto corrido aceita marcação mínima: **negrito** e [rótulo](/caminho-interno
 * ou https://...). Links com outros esquemas (javascript:, data:…) são recusados.
 */

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const SAFE_URL = /^(\/(?!\/)[^\s]*|https:\/\/[^\s]+)$/;

const inlineText = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Preencha o texto.")
    .max(max)
    .refine((value) => [...value.matchAll(LINK)].every((match) => SAFE_URL.test(match[2] ?? "")), {
      message: "Links devem ser internos (/caminho) ou https://.",
    });

const optionalInline = (max: number) => inlineText(max).optional().or(z.literal("").transform(() => undefined));
const imageId = z.uuid();

export const helpBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), level: z.union([z.literal(2), z.literal(3)]).default(2), text: z.string().trim().min(1).max(160) }),
  z.object({ type: z.literal("paragraph"), text: inlineText(4000) }),
  z.object({ type: z.literal("list"), ordered: z.boolean().default(false), items: z.array(inlineText(600)).min(1).max(40) }),
  z.object({
    type: z.literal("steps"),
    items: z
      .array(z.object({ title: z.string().trim().min(1).max(200), text: optionalInline(1500), imageId: imageId.optional() }))
      .min(1)
      .max(20),
  }),
  z.object({ type: z.literal("image"), imageId, alt: z.string().trim().min(1).max(255), caption: z.string().trim().max(300).optional() }),
  z.object({
    type: z.literal("callout"),
    tone: z.enum(["info", "tip", "warning"]).default("info"),
    title: z.string().trim().max(120).optional(),
    text: inlineText(1500),
  }),
  z.object({ type: z.literal("flow"), items: z.array(z.string().trim().min(1).max(80)).min(2).max(10) }),
  z.object({
    type: z.literal("faq"),
    items: z.array(z.object({ question: z.string().trim().min(1).max(300), answer: inlineText(2000) })).min(1).max(30),
  }),
]);

export const helpContentSchema = z.array(helpBlockSchema).max(200);

export type HelpBlock = z.infer<typeof helpBlockSchema>;

/** Texto puro do conteúdo (para busca), sem marcação. */
export function contentText(blocks: HelpBlock[]): string {
  const clean = (value: string | undefined) => (value ?? "").replace(LINK, "$1").replace(/\*\*/g, "");
  return blocks
    .flatMap((block) => {
      switch (block.type) {
        case "heading":
        case "paragraph":
          return [clean(block.text)];
        case "callout":
          return [clean(block.title), clean(block.text)];
        case "list":
        case "flow":
          return block.items.map(clean);
        case "steps":
          return block.items.flatMap((item) => [clean(item.title), clean(item.text)]);
        case "image":
          return [clean(block.alt), clean(block.caption)];
        case "faq":
          return block.items.flatMap((item) => [clean(item.question), clean(item.answer)]);
      }
    })
    .filter(Boolean)
    .join(" ");
}

/** Imagens usadas pelo conteúdo (para validar que existem). */
export function contentImageIds(blocks: HelpBlock[]): string[] {
  return blocks.flatMap((block) => {
    if (block.type === "image") return [block.imageId];
    if (block.type === "steps") return block.items.flatMap((item) => (item.imageId ? [item.imageId] : []));
    return [];
  });
}
