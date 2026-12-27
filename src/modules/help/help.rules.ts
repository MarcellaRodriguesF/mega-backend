/** Regras puras da Central de Ajuda: normalização, busca e visibilidade. */

export const HELP_ARTICLE_KINDS = ["GUIDE", "TUTORIAL", "FAQ", "CONCEPT", "FLOW"] as const;
export const HELP_ARTICLE_STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"] as const;
export type HelpArticleKind = (typeof HELP_ARTICLE_KINDS)[number];
export type HelpArticleStatus = (typeof HELP_ARTICLE_STATUSES)[number];

/** Minúsculas, sem acentos e com espaços simples. */
export function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function slugify(value: string) {
  return normalizeSearch(value).replace(/\s+/g, "-").slice(0, 110) || "artigo";
}

/** Palavras que não ajudam a busca ("como", "um", "de"…). */
const STOPWORDS = new Set([
  "a", "o", "as", "os", "um", "uma", "uns", "umas", "de", "da", "do", "das", "dos", "e", "em", "no", "na", "nos", "nas",
  "para", "por", "com", "como", "que", "qual", "quais", "se", "ao", "aos", "eu", "meu", "minha", "posso", "faco", "fazer", "onde",
]);

export function searchTerms(query: string) {
  return normalizeSearch(query)
    .split(" ")
    .filter((term) => term.length > 1 && !STOPWORDS.has(term));
}

export interface SearchableArticle {
  title: string;
  summary: string;
  keywords: string[];
  searchText: string;
}

/** Reduz o plural simples do português: "implantacoes" → "implantacao", "chamados" → "chamado". */
function singular(word: string) {
  return word.replace(/(oes|aes)$/, "ao").replace(/ns$/, "m").replace(/s$/, "");
}

/** O termo aparece como palavra (ou início de palavra), comparando singular com singular. */
function contains(text: string, term: string) {
  if (!text) return false;
  const target = singular(term);
  return text.split(" ").some((word) => {
    const base = singular(word);
    return base === target || word.startsWith(term) || (target.length >= 4 && base.startsWith(target));
  });
}

/**
 * Pontuação de relevância: todos os termos precisam aparecer em algum lugar;
 * título vale mais que palavras-chave, que valem mais que resumo e conteúdo.
 */
export function scoreArticle(article: SearchableArticle, terms: string[]) {
  if (!terms.length) return 0;
  const title = normalizeSearch(article.title);
  const keywords = normalizeSearch(article.keywords.join(" "));
  const summary = normalizeSearch(article.summary);
  const body = article.searchText;
  let score = 0;
  for (const term of terms) {
    const inTitle = contains(title, term);
    const inKeywords = contains(keywords, term);
    const inSummary = contains(summary, term);
    const inBody = contains(body, term);
    if (!inTitle && !inKeywords && !inSummary && !inBody) return 0;
    score += (inTitle ? 10 : 0) + (inKeywords ? 6 : 0) + (inSummary ? 3 : 0) + (inBody ? 1 : 0);
  }
  if (title.includes(terms.join(" "))) score += 8;
  return score;
}

/** Visível quando não exige permissão ou o perfil tem a permissão exigida (categoria e artigo). */
export function canSee(codes: ReadonlySet<string>, ...required: (string | null | undefined)[]) {
  return required.every((code) => !code || codes.has(code));
}
