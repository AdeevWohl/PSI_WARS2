import type { CUType, Payment, Seat } from '@psi-wars/shared';
import { paymentFromTypes, type CardDef, type Cost, type GameView, type LegalView } from '@psi-wars/engine';
import { costPips, createCardEl, describe, pipEl, updateOverlays } from '../render/card';
import { symbolEl } from '../render/symbols';
import { h } from './dom';
import { openReader, readable } from './reader';

export interface ModalHandle {
  close(): void;
  el: HTMLElement;
}

export function openModal(host: HTMLElement, title: string, sub: string | null, body: Node | null, actions: { label: string; primary?: boolean; danger?: boolean; onClick: () => void }[], opts: { dismissable?: boolean; className?: string } = {}): ModalHandle {
  const btns = actions.map((a) => h('button', { class: `btn${a.primary ? ' primary' : ''}${a.danger ? ' danger' : ''}`, onclick: () => a.onClick() }, a.label));
  const modal = h('div', { class: `modal panel ${opts.className ?? ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), sub ? h('p', { class: 'sub' }, sub) : null, body, btns.length ? h('div', { class: 'row' }, ...btns) : null);
  const backdrop = h('div', { class: 'modal-backdrop' }, modal);
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && opts.dismissable) {
      e.stopPropagation();
      close();
    }
  };
  if (opts.dismissable) backdrop.addEventListener('click', (e) => e.target === backdrop && close());
  document.addEventListener('keydown', onKey, true);
  host.appendChild(backdrop);
  requestAnimationFrame(() => (modal.querySelector('.btn.primary, .choice, .btn') as HTMLElement | null)?.focus({ preventScroll: true }));
  return { close, el: backdrop };
}

/**
 * A card laid out to be read. A click picks it (or, in a list that is only for looking, opens the
 * reader); holding it always opens the reader and never picks.
 */
export function cardChoice(def: CardDef | null, uid: string | null, label: string | null, onPick: (() => void) | null, view?: GameView): HTMLElement {
  const el = createCardEl(uid, def, { size: 'md' });
  const stats = uid ? view?.unitStats[uid] : undefined;
  if (def && stats) updateOverlays(el, def, { stats });
  const tile = h('button', {
    class: `choice${onPick ? '' : ' look'}`,
    onclick: () => (onPick ? onPick() : def && openReader({ def, stats })),
    'aria-label': label ? `${def?.name ?? ''} ${label}`.trim() : def?.name ?? 'choice',
    'aria-description': def ? describe(def) : undefined,
  }, el, label ? h('span', null, label) : null);
  return readable(tile, { read: () => (def ? { def, stats } : null) });
}

/**
 * How a list of n cards is laid out: a few cards are shown very large, and longer lists keep two whole
 * rows in view. The rest scrolls.
 */
export function listLayout(n: number): { width: number; columns: number } {
  if (n <= 4) return { width: 340, columns: Math.max(1, n) };
  if (n === 5) return { width: 304, columns: 5 };
  return { width: 262, columns: n === 6 ? 6 : n <= 8 ? 4 : n <= 10 ? 5 : 6 };
}

/** The cards of a list, sized to how many there are, with the reminder that holding one opens the reader. */
export function cardList(tiles: HTMLElement[], empty = 'No cards'): HTMLElement {
  const { width, columns } = listLayout(tiles.length);
  if (!tiles.length) return h('div', { class: 'card-list' }, h('div', { class: 'faint list-empty' }, empty));
  return h('div', { class: 'card-list', style: { '--w': `${width}px`, '--cols': String(columns) } as never },
    h('div', { class: 'choice-grid' }, ...tiles),
    h('p', { class: 'list-hint' }, 'Hold a card, or right-click it, to read it full size'));
}

const LIST_ORDER: Record<string, number> = { BattleUnit: 0, Equipment: 1, Power: 2, Trap: 3 };
const lights = (d: CardDef) => (d.cost ? costPips(d.cost).length : 0);

const CU_NAME: Record<string, string> = { G: 'Digital Splicing', B: 'Neurogenesis', R: 'Bio-Acceleration', P: 'Material Animation' };

export function paymentLabel(p: Payment): string {
  const parts = Object.entries(p.destroy).filter(([, n]) => n).map(([t, n]) => `${n} ${CU_NAME[t]}`);
  return parts.length ? `Destroy ${parts.join(' + ')}` : 'No Creation Units destroyed';
}

/**
 * Creation Unit picker (v0.4.1): click the exact Creation Units to deplete or burn. Each click cycles a
 * unit: unused → deplete → burn (when the cost burns) → unused. The engine's suggestion is preselected;
 * "Pay" works only when the chosen units pay the cost exactly. Fortified units (🛡) are depleted instead
 * of destroyed when burned, and their Fortification is used up — so whether to use it is your choice.
 */
export function pickPayment(host: HTMLElement, view: GameView, seat: Seat, def: CardDef, cost: Cost, suggested: Payment | null): Promise<Payment | null> {
  return new Promise((resolve) => {
    const ready = (view.players[seat]?.cus ?? []).filter((u) => view.cards[u] && !view.cards[u]!.depleted);
    const typeOf = (u: string) => view.defs[view.cards[u]!.cardId]!.cuType as CUType;
    const fortified = (u: string) => {
      const eq = view.cards[u]!.equipment;
      return !!eq && !!view.cards[eq] && view.defs[view.cards[eq]!.cardId]!.effects.some((e) => e.effect === 'FortifyResource');
    };
    const burns = cost.W + (cost.burns?.length ?? 0) > 0;
    const state = new Map<string, '' | 'deplete' | 'burn'>(ready.map((u) => [u, '']));
    // Preselect the suggestion: depletions from unfortified units, burns from fortified ones first.
    if (suggested) {
      const want = (types: CUType[], mode: 'deplete' | 'burn') => {
        for (const t of types) {
          const pool = ready.filter((u) => typeOf(u) === t && state.get(u) === '').sort((a, b) => (mode === 'burn' ? Number(fortified(b)) - Number(fortified(a)) : Number(fortified(a)) - Number(fortified(b))));
          if (pool[0]) state.set(pool[0], mode);
        }
      };
      const fixed: CUType[] = [];
      for (const t of ['G', 'B', 'R', 'P'] as CUType[]) for (let k = 0; k < cost[t]; k++) fixed.push(t);
      for (const [t, n] of Object.entries(suggested.any ?? {})) for (let k = 0; k < (n ?? 0); k++) fixed.push(t as CUType);
      want([...fixed, ...(suggested.choice ?? [])], 'deplete');
      const b: CUType[] = [];
      for (const [t, n] of Object.entries(suggested.destroy)) for (let k = 0; k < (n ?? 0); k++) b.push(t as CUType);
      want([...b, ...(suggested.burns ?? [])], 'burn');
    }
    const status = h('div', { class: 'pay-status' });
    const grid = h('div', { class: 'pay-grid' });
    const payBtn = h('button', { class: 'btn primary' }, 'Pay') as HTMLButtonElement;
    const current = (): Payment | null => {
      const dep = ready.filter((u) => state.get(u) === 'deplete');
      const brn = ready.filter((u) => state.get(u) === 'burn');
      const p = paymentFromTypes(cost, dep.map(typeOf), brn.map(typeOf));
      return p ? { ...p, pick: { deplete: dep, burn: brn } } : null;
    };
    const draw = () => {
      grid.replaceChildren(...ready.map((u) => {
        const st = state.get(u)!;
        return h('button', {
          class: `pay-cu cu-${typeOf(u)} ${st}${st === 'burn' && fortified(u) ? ' saved' : ''}`, title: `${view.defs[view.cards[u]!.cardId]!.name}${fortified(u) ? ' (fortified: if you burn it, it is only depleted and the Fortification is used up)' : ''}`,
          onclick: () => {
            const next = st === '' ? 'deplete' : st === 'deplete' && burns ? 'burn' : '';
            state.set(u, next);
            draw();
          },
        }, symbolEl([typeOf(u)], st === 'burn' && !fortified(u)), fortified(u) ? h('span', { class: 'pay-fort', 'aria-hidden': 'true' }, '🛡') : null, h('span', { class: 'pay-mode' }, st === 'deplete' ? 'Deplete' : st === 'burn' ? (fortified(u) ? 'Saved' : 'Burn') : '—'));
      }));
      const p = current();
      payBtn.disabled = !p;
      const saves = !!p?.pick?.burn.some(fortified);
      status.textContent = p ? `These Creation Units pay the cost exactly.${saves ? ' The fortified one is not destroyed, only depleted; its Fortification is used up.' : ''}` : 'Choose Creation Units until they pay the cost exactly (each unit pays one light).';
      status.classList.toggle('ok', !!p);
    };
    payBtn.onclick = () => {
      const p = current();
      if (!p) return;
      m.close();
      resolve(p);
    };
    const body = h('div', { class: 'pay-box' }, h('div', { class: 'pay-cost' }, h('span', { class: 'dim' }, 'Cost'), h('div', { class: 'lf-pips row big' }, costPips(cost).map(pipEl))), grid, status);
    const m = openModal(host, `Pay for ${def.name}`, 'Click a Creation Unit to deplete it; click again to burn it (if the cost burns). A symbol cut in two is burned: that unit is destroyed.', body, [{ label: 'Cancel', onClick: () => { m.close(); resolve(null); } }], { dismissable: false });
    m.el.querySelector('.modal > .row')?.appendChild(payBtn);
    draw();
  });
}

/** Prompt modals for decisions that interrupt resolution. */
export function promptModal(host: HTMLElement, view: GameView, legal: LegalView, answer: (choice: unknown) => void, names: (s: unknown) => string): ModalHandle | null {
  const p = legal.prompt;
  const info = (p.info ?? {}) as Record<string, any>;
  const defOfUid = (uid: string) => view.defs[view.cards[uid]?.cardId ?? ''] ?? null;
  switch (p.kind) {
    case 'oracle': {
      const def = defOfUid(info.uid);
      const body = def ? cardList([cardChoice(def, info.uid, null, null)]) : null;
      let m: ModalHandle;
      m = openModal(host, 'Creation Oracle', 'Keep it in hand to use in a later Creation phase (free), or use it now: search your Resource Deck for a Creation Unit and put it into your Lab.', body, [
        { label: 'Keep in hand', onClick: () => { m.close(); answer('keep'); } },
        { label: 'Use now', primary: true, onClick: () => { m.close(); answer('use'); } },
      ]);
      return m;
    }
    case 'chooseCard': {
      let m: ModalHandle;
      const byCardId = !!info.byCardId;
      const defOf = (o: string) => (byCardId ? view.defs[o] ?? null : defOfUid(o));
      let opts = (p.options ?? []).filter((o): o is string => o !== null);
      // Copies of a card in a pile are the same choice: a long list shows each card once, with its count
      const copies = new Map<string, number>();
      if (opts.length > 5 && ['battleDeck', 'discard'].includes(String(info.zone))) {
        const first = new Map<string, string>();
        for (const o of opts) {
          const id = defOf(o)?.id ?? o;
          if (!first.has(id)) first.set(id, o);
          copies.set(first.get(id)!, (copies.get(first.get(id)!) ?? 0) + 1);
        }
        opts = [...first.values()].sort((a, b) => {
          const [x, y] = [defOf(a), defOf(b)];
          return x && y ? (LIST_ORDER[x.cardType] ?? 9) - (LIST_ORDER[y.cardType] ?? 9) || lights(x) - lights(y) || x.name.localeCompare(y.name) : 0;
        });
      }
      const choices = opts.map((o) => {
        const n = copies.get(o) ?? 1;
        const tile = cardChoice(defOf(o), byCardId ? null : o, info.reveal ? 'Reveal' : null, () => { m.close(); answer(o); }, view);
        if (n > 1) tile.append(h('b', { class: 'copies', title: `${n} copies` }, `×${n}`));
        return tile;
      });
      // Everything that was turned over stays in sight; what cannot be taken says so
      const revealed = info.revealed as { uid: string; cardId: string; fits: boolean }[] | undefined;
      if (revealed) {
        const tiles = new Map(opts.map((o, i) => [o, choices[i]!]));
        choices.splice(0, choices.length, ...revealed.map((r) => {
          if (tiles.has(r.uid)) return tiles.get(r.uid)!;
          const tile = cardChoice(view.defs[r.cardId] ?? null, null, `Not a ${info.wanted}`, null, view);
          tile.classList.add('off');
          return tile;
        }));
      }
      const actions = (p.options ?? []).includes(null) ? [{ label: revealed ? 'Take none' : 'Decline', onClick: () => { m.close(); answer(null); } }] : [];
      const sub = info.reveal ? 'Your opponent won the battle: choose one Power to show them. It stays in your hand.' : revealed ? `Click a glowing card to create it for free. ${revealed.length > 1 ? 'The others go' : 'Otherwise it goes'} to the bottom of your deck. Everyone can see these cards.` : info.zone === 'battleDeck' ? 'Only you can see these cards. The deck is shuffled afterwards.' : null;
      m = openModal(host, p.label, sub, cardList(choices), actions, { className: 'modal-cards' });
      return m;
    }
    case 'battleOrder': {
      let m: ModalHandle;
      const choices = (p.options ?? []).map((id) => {
        const atk = view.battle?.attacks.find((a) => a.id === id);
        const def = id ? defOfUid(id) : null;
        const vs = atk?.blockers.map((u) => defOfUid(u)?.name).join(' + ');
        return cardChoice(def, id, vs ? `vs ${vs}` : null, () => { m.close(); answer(id); }, view);
      });
      m = openModal(host, 'Choose the next battle', 'Battles resolve one at a time in the order you choose; Commander auras only count while the Commander is still in play.', cardList(choices), [], { className: 'modal-cards' });
      return m;
    }
    case 'decide': {
      let m: ModalHandle;
      const labels = (info.labels ?? {}) as Record<string, string>;
      const def = info.uid ? defOfUid(info.uid) : null;
      const opts = (p.options ?? []).filter((o): o is string => o !== null);
      const faces = !!info.lockOn;
      // Choosing between cards that are not on the table: show them, a name is not enough to go by
      const shown = opts.map((o) => (view.cards[o]?.zone === 'lab' ? null : defOfUid(o) ?? view.defs[o.split(':')[1] ?? ''] ?? null));
      if (opts.length > 1 && shown.every(Boolean)) {
        const tiles = opts.map((o, i) => cardChoice(shown[i]!, null, labels[o]?.replace(`${shown[i]!.name}: `, '').replace(`${shown[i]!.name} `, '') ?? null, () => { m.close(); answer(o); }));
        const none = (p.options ?? []).includes(null) ? [{ label: String(info.noneLabel ?? 'No'), onClick: () => { m.close(); answer(null); } }] : [];
        m = openModal(host, p.label, String(info.text ?? ''), cardList(tiles), none, { className: 'modal-cards' });
        return m;
      }
      // A card only you were shown (Scout Drone) is what the question is about, not the unit that asks it
      const seen = info.seen ? view.defs[String(info.seen)] ?? null : null;
      const asked = seen ? cardChoice(seen, null, 'Top of your Battle Deck', null) : def ? cardChoice(def, info.uid, null, null, view) : null;
      if (seen) asked!.classList.add('seen');
      const body = h('div', { class: 'decide-box' },
        asked,
        faces ? h('p', { class: 'dim cost-line' }, 'Cost: ', h('span', { class: 'lf-pips row' }, costPips(info.cost as Cost | undefined).map(pipEl)), ' Raw face 6 counts as numeric 4.') : null,
      );
      const actions = [
        ...((p.options ?? []).includes(null) ? [{ label: String(info.noneLabel ?? 'No'), onClick: () => { m.close(); answer(null); } }] : []),
        ...opts.map((o, i) => ({ label: labels[o] ?? o, primary: i === 0 && !faces, onClick: () => { m.close(); answer(o); } })),
      ];
      m = openModal(host, p.label, String(info.text ?? ''), body, actions, { className: 'modal-low' });
      return m;
    }
    case 'optionalRoll': {
      const def = defOfUid(info.uid);
      let m: ModalHandle;
      m = openModal(host, def ? `${def.name}` : 'Optional roll', def?.text ?? p.label, def ? cardList([cardChoice(def, info.uid, null, null, view)]) : null, [
        { label: "Don't roll", onClick: () => { m.close(); answer(false); } },
        { label: 'Roll the red die', primary: true, onClick: () => { m.close(); answer(true); } },
      ]);
      return m;
    }
    case 'reroll': {
      let m: ModalHandle;
      const body = h(
        'div',
        { class: 'reroll-box' },
        h('div', { class: 'reroll-totals' },
          h('div', null, h('div', { class: 'dim' }, 'Your Physical total'), h('div', { class: 'big-num' }, String(info.yourTotal))),
          h('div', { class: 'vs' }, 'vs'),
          h('div', null, h('div', { class: 'dim' }, "Opponent's Physical total"), h('div', { class: 'big-num' }, String(info.theirTotal))),
        ),
        h('p', { class: 'dim' }, `You have a surviving re-roll icon${info.rerollsLeft > 1 ? ` (${info.rerollsLeft} left)` : ''}. The new roll replaces this one. Obliteration is checked after all re-rolls.`),
      );
      m = openModal(host, 'Re-roll your Physical die?', null, body, [
        { label: 'Keep result', onClick: () => { m.close(); answer(false); } },
        { label: 'Re-roll', primary: true, onClick: () => { m.close(); answer(true); } },
      ], { className: 'modal-low' });
      void names;
      return m;
    }
    default:
      return null;
  }
}
