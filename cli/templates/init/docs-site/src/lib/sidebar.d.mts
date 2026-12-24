// Types for sidebar.mjs, which astro.config.mjs also reads.
type Badge = { text: string; variant: 'note' | 'danger' | 'success' | 'caution' | 'tip' | 'default' };
export type SidebarItem =
  | { label: string; link: string; badge?: Badge }
  | { label: string; items: SidebarItem[]; collapsed?: boolean; badge?: Badge };
export const MANY: number;
export const COMPACT: number;
export function compact(specs: unknown): boolean;
export function sidebarFor(specs: unknown, current?: string | null): SidebarItem[];
export function servicePages(service: unknown): { label: string; link: string }[];
export function domainLink(label: string, name?: string | null): string;
export function domainAnchor(label: string): string;
