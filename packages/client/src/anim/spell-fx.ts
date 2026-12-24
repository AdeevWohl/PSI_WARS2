/** How a card's targeting looks while aiming (CSS classes aim-<style>). What the card then does is in power-fx.ts. */
export const AIM_STYLE: Record<string, string> = { PW_OS: 'zap', TR_GSF: 'frost' };
export const aimStyle = (cardId: string): string => AIM_STYLE[cardId] ?? 'mark';
