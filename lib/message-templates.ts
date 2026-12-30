export const MESSAGE_CATEGORIES = ['Cobrança', 'Crédito', 'Regularização', 'Outros'] as const;
export type MessageCategory = typeof MESSAGE_CATEGORIES[number];
export const TITLE_LIMIT = 100;
export const BODY_LIMIT = 10000;

export type MessageTemplate = {
  id: string;
  title: string;
  category: MessageCategory;
  body: string;
  version: number;
  updated_at: string;
};
