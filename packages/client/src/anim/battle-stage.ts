/**
 * Battle spotlight (Change Request 1, Part D5): each blocked battle is shown big in the centre,
 * one step at a time — the two fighters, a labelled row per battle (Cyber, Psionic, Physical)
 * with its dice and "strength + die = total", who is Disoriented and why, and the result in
 * words. Purely presentation: it only displays engine events.
 */
import type { Ability, GameEvent, Seat } from '@psi-wars/shared';
import type { CardDef, GameView } from '@psi-wars/engine';
import { createCardEl, updateOverlays } from '../render/card';
import { DIE_COLOR } from '../render/dice';
import { SEAT_COLORS } from '../render/board';
import { h, whose } from '../ui/dom';
import type { Sfx, Voice } from '../audio';
import { DUR, EASE, type Timeline } from './timeline';


const LABEL: Record<Ability, string> = { cyber: 'CYBER BATTLE', psionic: 'PSIONIC BATTLE', physical: 'PHYSICAL BATTLE' };
const NAME: Record<Ability, string> = { cyber: 'Cyber', psionic: 'Psionic', physical: 'Physical' };

interface SideInfo {
  units: string[];
  seat: Seat;
}

/** Plays a sound, higher or lower than usual if asked. */
type Hear = (name: Sfx, voice?: Voice) => void;

export class BattleStage {
  readonly el: HTMLElement;
  readonly attackId: string;
  private rows = {} as Record<Ability, { row: HTMLElement; att: HTMLElement; def: HTMLElement; attDie: HTMLElement; defDie: HTMLElement; note: HTMLElement; line: () => HTMLElement }>;
  private cols: Record<'att' | 'def', { col: HTMLElement; tag: HTMLElement }>;
  private result = h('div', { class: 'bs-result' });
  private closed = false;
  private units: Record<'att' | 'def', string[]>;

  constructor(host: HTMLElement, private tl: Timeline, private view: GameView, attackId: string, att: SideInfo, def: SideInfo, private names: (seat: unknown) => string, private gear: (uid: string) => CardDef | undefined = () => undefined) {
    this.attackId = attackId;
    this.units = { att: att.units, def: def.units };
    const column = (side: 'att' | 'def', info: SideInfo) => {
      const tag = h('div', { class: 'bs-tag' });
      const cards = h('div', { class: `bs-cards n${Math.min(info.units.length, 2)}` }, ...info.units.map((u) => this.cardFor(u)));
      const label = h('div', { class: 'bs-who', style: { color: SEAT_COLORS[info.seat] } }, `${side === 'att' ? 'ATTACKER' : 'DEFENDER'} · ${this.names(info.seat)}`);
      const nm = h('div', { class: 'bs-name' }, info.units.map((u) => this.cardName(u)).join(' + '));
      const col = h('div', { class: `bs-col bs-${side}`, style: { '--seat-color': SEAT_COLORS[info.seat] } as any }, label, cards, nm, tag);
      return { col, tag };
    };
    this.cols = { att: column('att', att), def: column('def', def) };
    const mid = h('div', { class: 'bs-mid' });
    for (const ab of ['cyber', 'psionic', 'physical'] as const) {
      const r = {
        attDie: h('div', { class: 'bs-die' }),
        defDie: h('div', { class: 'bs-die' }),
        att: h('div', { class: 'bs-eq att' }),
        def: h('div', { class: 'bs-eq def' }),
        note: h('div', { class: 'bs-note' }),
        row: h('div', { class: `bs-row r-${ab} pending`, style: { '--ab': DIE_COLOR[ab] } as any }),
        line: () => r.row.querySelector('.bs-line') as HTMLElement,
      };
      r.row.append(h('div', { class: 'bs-label' }, LABEL[ab]), h('div', { class: 'bs-line' }, r.attDie, r.att, h('span', { class: 'bs-vs' }, 'vs'), r.def, r.defDie), r.note);
      this.rows[ab] = r;
      mid.append(r.row);
    }
    this.el = h('div', { class: 'battle-stage', 'aria-hidden': 'true' }, h('div', { class: 'bs-backdrop' }), h('div', { class: 'bs-panel' }, this.cols.att.col, mid, this.cols.def.col), this.result);
    host.appendChild(this.el);
    if (!tl.instant) {
      tl.animate(this.el.querySelector('.bs-backdrop')!, [{ opacity: 0 }, { opacity: 1 }], { duration: DUR.std, easing: EASE.outCubic });
      tl.animate(this.cols.att.col, [{ transform: 'translateX(-260px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: DUR.travel, easing: EASE.outQuint });
      tl.animate(this.cols.def.col, [{ transform: 'translateX(260px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: DUR.travel, easing: EASE.outQuint });
      tl.animate(mid, [{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'none' }], { duration: DUR.travel, easing: EASE.outCubic, delay: 120 });
    }
  }

  private cardName(uid: string): string {
    const c = this.view.cards[uid];
    return (c && this.view.defs[c.cardId]?.name) || 'Unit';
  }

  private cardFor(uid: string): HTMLElement {
    const c = this.view.cards[uid];
    const def = c ? this.view.defs[c.cardId] ?? null : null;
    const el = createCardEl(null, def, { size: 'md' });
    if (def) updateOverlays(el, def, { stats: this.view.unitStats[uid] });
    el.classList.add('unit');
    const eq = this.gear(uid);
    const hung = eq && createCardEl(null, eq, { size: 'md' });
    if (hung) {
      updateOverlays(hung, eq);
      hung.classList.add('equip');
    }
    return h('div', { class: 'bs-unit' }, hung, el);
  }

  /** The 3D view goes above the panel and below the result line. */
  get slot(): [HTMLElement, Element] {
    return [this.el, this.result];
  }

  /** Where the dice for one ability and side go (null if this stage is closed). */
  dieSlot(side: 'att' | 'def', ab: Ability): HTMLElement | null {
    if (this.closed) return null;
    const r = this.rows[ab];
    r.row.classList.remove('pending');
    return side === 'att' ? r.attDie : r.defDie;
  }

  async disoriented(e: GameEvent): Promise<void> {
    const side = e.side as 'att' | 'def';
    const ab = (e.ability as Ability) ?? 'cyber';
    const r = this.rows[ab];
    r.row.classList.remove('pending');
    if (e.auto) {
      r.note.textContent = `${side === 'att' ? 'Attacker' : 'Defender'} has no ${NAME[ab]} — automatically Disoriented`;
      r.note.classList.add('show');
    }
    const tag = this.cols[side].tag;
    tag.textContent = 'DISORIENTED — can’t destroy';
    tag.classList.add('show', 'dis');
    this.cols[side].col.classList.add('disoriented');
    if (!this.tl.instant) await this.tl.done(this.tl.animate(tag, [{ transform: 'scale(1.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: DUR.std, easing: EASE.outBack }));
  }

  /** True once the dice have been played step by step (later dice events then add nothing). */
  presented = false;
  private physicalShown = false;

  /**
   * Play the battles one at a time: Cyber, then Psionic, then Physical. Each row rolls its two
   * dice slowly, shows "strength + die = total", and says who won before the next row starts.
   * `ahead` = this battle's events that follow the dice in the same batch.
   */
  async playDice(dice: GameEvent, ahead: GameEvent[], diceTable: Record<Ability, Record<string, { bonus: number }>>, makeDie: (ab: Ability, side: number, who: 'att' | 'def') => { el: HTMLElement; roll: (delay: number, duration: number, dir: 1 | -1) => Animation | null; shatter: () => void }, sfx: Hear): Promise<void> {
    this.presented = true;
    const att = dice.att as Record<string, any>;
    const def = dice.def as Record<string, any>;
    // Side 0 is a Calibrated die: a fixed +2
    const bonusOf = (ab: Ability, face: unknown): number => (face === 0 ? 2 : diceTable[ab][String(face)]?.bonus ?? 0);
    const resolved = ahead.find((x) => x.type === 'BattleResolved') as Record<string, any> | undefined;
    // Battles that don't happen take no room
    const none = (ab: Ability) => (att[ab] ?? null) === null && !ahead.some((x) => x.type === 'Disoriented' && x.auto && x.ability === ab);
    for (const ab of ['cyber', 'psionic', 'physical'] as const) this.rows[ab].row.classList.toggle('skipped', none(ab));
    for (const ab of ['cyber', 'psionic', 'physical'] as const) {
      if (none(ab)) continue;
      const r = this.rows[ab];
      for (const k of ['cyber', 'psionic', 'physical'] as const) this.rows[k].row.classList.toggle('active', k === ab);
      r.row.classList.remove('pending');
      const auto = ahead.find((x) => x.type === 'Disoriented' && x.auto && x.ability === ab);
      if (auto) {
        const loser = auto.side as 'att' | 'def';
        r.note.textContent = `${loser === 'att' ? 'Attacker' : 'Defender'} has no ${NAME[ab]} to fight with — automatically Disoriented`;
        r.note.classList.add('show');
        r.row.classList.add(`won-${loser === 'att' ? 'def' : 'att'}`);
        await this.disoriented(auto);
        sfx('disorient');
        await this.tl.wait(800);
        continue;
      }
      // Roll this battle's two dice, slowly.
      const dA = makeDie(ab, att[ab], 'att');
      const dD = makeDie(ab, def[ab], 'def');
      r.attDie.replaceChildren(dA.el);
      r.defDie.replaceChildren(dD.el);
      sfx('dice');
      const a1 = dA.roll(0, 1900, 1);
      const a2 = dD.roll(160, 1900, -1);
      await Promise.all([this.tl.done(a1), this.tl.done(a2)]);
      // Obliteration
      const obl = ahead.find((x) => x.type === 'Obliterated' && x.die === ab);
      if (obl) {
        sfx('obliterate');
        if (obl.by === 'both' || obl.by === 'att') dD.shatter();
        if (obl.by === 'both' || obl.by === 'def') dA.shatter();
        r.note.textContent = obl.by === 'both' ? 'Both rolled Obliterate — both dice destroyed' : `${obl.by === 'att' ? 'Attacker' : 'Defender'} rolled Obliterate — the other die is destroyed`;
        r.note.classList.add('show');
        await this.tl.wait(700);
      }
      // Totals (exact from the result when it is in this batch; otherwise from the dice table).
      let ta: number | null;
      let td: number | null;
      let eqA: string;
      let eqD: string;
      const killed = (side: 'att' | 'def') => !!obl && (obl.by === 'both' || obl.by === (side === 'att' ? 'def' : 'att'));
      const strA = Number(att.str?.[ab] ?? 0);
      const strD = Number(def.str?.[ab] ?? 0);
      if (resolved?.att?.[ab] && resolved?.def?.[ab]) {
        ta = resolved.att[ab].total;
        td = resolved.def[ab].total;
        eqA = this.eq(resolved.att[ab]);
        eqD = this.eq(resolved.def[ab]);
      } else if (ab !== 'physical') {
        const bonus = (side: 'att' | 'def', face: number) => (killed(side) ? 0 : bonusOf(ab, face));
        ta = strA + bonus('att', att[ab]);
        td = strD + bonus('def', def[ab]);
        eqA = `${strA} + ${ta - strA} = `;
        eqD = `${strD} + ${td - strD} = `;
      } else {
        // Physical before any re-roll: strength + die + 1 for each surviving Cyber/Psionic side 5.
        const dieKilled = (a: Ability, side: 'att' | 'def') => ahead.some((x) => x.type === 'Obliterated' && x.die === a && (x.by === 'both' || x.by === (side === 'att' ? 'def' : 'att')));
        const plus = (side: 'att' | 'def', d: Record<string, any>) => (['cyber', 'psionic'] as const).reduce((n, a) => n + (d[a] != null && !dieKilled(a, side) ? Number((diceTable[a][String(d[a])] as { physicalPlus?: number } | undefined)?.physicalPlus ?? 0) : 0), 0);
        const pbA = killed('att') ? 0 : bonusOf('physical', att.physical);
        const pbD = killed('def') ? 0 : bonusOf('physical', def.physical);
        const xA = plus('att', att);
        const xD = plus('def', def);
        const pa = strA + pbA + xA;
        const pd = strD + pbD + xD;
        eqA = `${strA} + ${pbA}${xA ? ` + ${xA}` : ''} = `;
        eqD = `${strD} + ${pbD}${xD ? ` + ${xD}` : ''} = `;
        r.att.replaceChildren(this.sum('att', ab, strA, eqA), h('b', null, String(pa)));
        r.def.replaceChildren(this.sum('def', ab, strD, eqD), h('b', null, String(pd)));
        r.note.textContent = 'Before any re-roll — a re-roll icon lets that side roll its Physical die again';
        r.note.classList.add('show');
        continue;
      }
      const sA = Number(resolved?.att?.[ab]?.strength ?? strA);
      const sD = Number(resolved?.def?.[ab]?.strength ?? strD);
      r.att.replaceChildren(this.sum('att', ab, sA, eqA), h('b', null, ta === null ? '?' : String(ta)));
      r.def.replaceChildren(this.sum('def', ab, sD, eqD), h('b', null, td === null ? '?' : String(td)));
      if (ta !== null && td !== null) await this.countUp(ab, [sA, sD], [ta, td], sfx);
      if (ta === null || td === null) continue; // Physical waits for re-roll decisions
      if (ab === 'physical') this.physicalShown = true;
      const w = ta > td ? 'att' : td > ta ? 'def' : null;
      if (w) {
        await this.strike(ab, w, (w === 'att' ? sA : sD) < (w === 'att' ? sD : sA), sfx);
        if (ab !== 'physical') {
          const dis = ahead.find((x) => x.type === 'Disoriented' && x.ability === ab && !x.auto);
          if (dis) {
            await this.tl.wait(200);
            await this.disoriented(dis);
            sfx('disorient');
          }
        }
      } else {
        const fallen = [resolved?.att, resolved?.def].filter((x) => x?.destroyed).length;
        r.note.textContent = ab !== 'physical' ? 'Tie — nobody is Disoriented' : `Tie on Physical${['', ' — only the Disoriented side is destroyed', ' — both are destroyed'][fallen]}`;
        r.note.classList.add('show');
      }
      await this.tl.wait(ab === 'physical' ? 450 : 800); // Physical: the result line follows, and holds
    }
    for (const k of ['cyber', 'psionic', 'physical'] as const) this.rows[k].row.classList.remove('active');
  }

  private eq(p: { strength: number; total: number; side5?: number }): string {
    const bonus = p.total - p.strength - (p.side5 ?? 0);
    return `${p.strength} ${bonus >= 0 ? '+' : '−'} ${Math.abs(bonus)}${p.side5 ? ` + ${p.side5}` : ''} = `;
  }

  /** "4 + 3 = " with the strength marked when part of it is only temporary. */
  private sum(side: 'att' | 'def', ab: Ability, strength: number, eq: string): HTMLElement {
    const temp = this.units[side].reduce((n, u) => n + (this.view.unitStats[u]?.temp?.[ab] ?? 0), 0);
    const hurt = ab === 'physical' ? this.units[side].reduce((n, u) => n + (this.view.unitStats[u]?.damage ?? 0), 0) : 0;
    if (!temp && !hurt) return h('span', { class: 'bs-sum' }, eq);
    const whole = strength + hurt;
    const note = `${whole - temp}${temp ? ` ${temp > 0 ? '+' : '−'}${Math.abs(temp)}` : ''}${hurt ? ` −${hurt} hit` : ''}`;
    return h('span', { class: 'bs-sum' }, h('span', { class: `bs-temp${hurt ? ' hurt' : temp < 0 ? ' loss' : ''}`, 'data-temp': note }, String(strength)), eq.slice(String(strength).length));
  }

  /** Both totals climb from the strength to the result, a step at a time, each step a little higher. */
  private async countUp(ab: Ability, from: [number, number], to: [number, number], sfx: Hear): Promise<void> {
    if (this.tl.instant) return;
    const r = this.rows[ab];
    const nums = [r.att, r.def].map((x) => x.querySelector('b')!);
    const steps = Math.min(6, Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])));
    for (let k = 0; k <= steps; k++) {
      nums.forEach((b, i) => (b.textContent = String(Math.round(from[i]! + ((to[i]! - from[i]!) * k) / (steps || 1)))));
      if (k) sfx('total', { pitch: 1 + k * 0.09 });
      if (k < steps) await this.tl.wait(80);
    }
    await this.tl.wait(140);
  }

  /** The higher total strikes the lower: it draws back, hits, stops dead, and the other is knocked aside. */
  private async strike(ab: Ability, w: 'att' | 'def', upset: boolean, sfx: Hear): Promise<void> {
    const r = this.rows[ab];
    const l = w === 'att' ? 'def' : 'att';
    const dir = w === 'att' ? 1 : -1;
    const win = r[w].querySelector('b')!;
    const lose = r[l].querySelector('b')!;
    if (!this.tl.instant) {
      const HIT = 0.42;
      const STOP = 0.58;
      this.tl.animate(win, [
        { transform: 'none', easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        { transform: `translateX(${-dir * 16}px) scale(1.25)`, offset: 0.24, easing: 'cubic-bezier(0.6, 0, 1, 0.4)' },
        { transform: `translateX(${dir * 46}px) scale(1.7)`, offset: HIT },
        { transform: `translateX(${dir * 46}px) scale(1.7)`, offset: STOP, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        { transform: 'scale(1.2)' },
      ], { duration: 520, fill: 'forwards' });
      this.tl.animate(lose, [
        { transform: 'none', opacity: 1, offset: 0 },
        { transform: 'none', opacity: 1, offset: HIT },
        { transform: `translateX(${dir * 6}px) scale(0.9)`, opacity: 1, offset: STOP, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        { transform: `translateX(${l === 'def' ? 10 : 4}px) rotate(${dir * 9}deg) scale(0.82)`, opacity: 0.45 },
      ], { duration: 520, fill: 'forwards' });
      await this.tl.wait(520 * HIT);
      sfx('clank', { pitch: ab === 'physical' ? 0.8 : 1.1 });
      const cards = this.cols[l].col.querySelector('.bs-cards');
      if (cards) this.tl.animate(cards, [{ transform: 'none' }, { transform: `translateX(${dir * (ab === 'physical' ? 20 : 9)}px) rotate(${dir * (ab === 'physical' ? 3 : 1)}deg)`, offset: 0.25 }, { transform: 'none' }], { duration: 380, easing: EASE.outCubic });
      if (upset) sfx('upset');
    }
    r.row.classList.add(`won-${w}`);
    this.flashWinner(ab, w, upset);
    await this.tl.wait(300);
  }

  /** `upset`: the weaker side won it on the dice. */
  private flashWinner(ab: Ability, w: 'att' | 'def', upset: boolean): void {
    const r = this.rows[ab];
    const tag = h('div', { class: `bs-win${upset ? ' upset' : ''}`, style: { '--ab': DIE_COLOR[ab] } as any }, `${w === 'att' ? 'ATTACKER' : 'DEFENDER'} WINS ${NAME[ab].toUpperCase()}`, upset ? h('small', null, 'against the odds') : null);
    r.row.appendChild(tag);
    // Pops in, holds, then fades so the sums underneath can be read again.
    if (this.tl.instant) tag.remove();
    else this.tl.done(this.tl.animate(tag, [{ transform: 'translate(-50%, -50%) scale(1.8)', opacity: 0 }, { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: 0.15 }, { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: 0.7 }, { transform: 'translate(-50%, -50%) scale(0.85)', opacity: 0 }], { duration: 1500, easing: 'ease-out', fill: 'forwards' })).then(() => tag.remove());
  }

  /** Reveal each battle's maths in turn, then say what happened (unless the 3D clash will show it). */
  async resolved(e: GameEvent, tell = true, sfx: Hear = () => {}, damaged: GameEvent[] = []): Promise<void> {
    type Part = { strength: number; die: number; total: number; side5?: number } | null;
    const att = e.att as Record<string, any>;
    const def = e.def as Record<string, any>;
    const winners = e.winners as Record<Ability, 'att' | 'def' | null>;
    for (const ab of ['cyber', 'psionic', 'physical'] as const) {
      if (this.presented && (ab !== 'physical' || this.physicalShown)) continue;
      const r = this.rows[ab];
      if (ab === 'physical') r.note.classList.remove('show');
      const a: Part = att[ab];
      const d: Part = def[ab];
      if (!a || !d) {
        if (!winners[ab] && !r.note.classList.contains('show')) r.row.classList.add('skipped');
        r.row.classList.remove('pending');
        if (winners[ab]) r.row.classList.add(`won-${winners[ab]}`);
        continue;
      }
      const eq = (p: NonNullable<Part>) => {
        const bonus = p.total - p.strength - (p.side5 ?? 0);
        return `${p.strength} ${bonus >= 0 ? '+' : '−'} ${Math.abs(bonus)}${p.side5 ? ` + ${p.side5}` : ''} = `;
      };
      r.att.replaceChildren(h('span', { class: 'bs-sum' }, eq(a)), h('b', null, String(a.total)));
      r.def.replaceChildren(h('span', { class: 'bs-sum' }, eq(d)), h('b', null, String(d.total)));
      r.row.classList.remove('pending');
      const w = winners[ab];
      if (!w && ab !== 'physical') {
        r.note.textContent = 'Tie — nobody is Disoriented';
        r.note.classList.add('show');
      }
      await this.countUp(ab, [a.strength, d.strength], [a.total, d.total], sfx);
      if (w) await this.strike(ab, w, (w === 'att' ? a : d).strength < (w === 'att' ? d : a).strength, sfx);
      await this.tl.wait(260);
    }
    if (tell) this.outcome(e, damaged);
  }

  /** Say how the battle ended, in words. */
  outcome(e: GameEvent, damaged: GameEvent[] = []): void {
    const att = e.att as Record<string, any>;
    const def = e.def as Record<string, any>;
    const winners = e.winners as Record<Ability, 'att' | 'def' | null>;
    const cards = (side: 'att' | 'def') => ((side === 'att' ? att : def).units as string[]).map((u) => this.cardName(u)).join(' + ');
    const twins = cards('att') === cards('def');
    const names = (side: 'att' | 'def') => (twins ? `${whose(this.names((side === 'att' ? att : def).seat))} ` : '') + cards(side);
    const w = winners.physical;
    const total = damaged.reduce((n, x) => n + Number(x.amount), 0);
    // A Stack's damage is dealt once its owner has said to which card
    const due = total || !w ? 0 : Number((e.hurt as Record<string, number> | undefined)?.[w] ?? 0);
    const cost = total ? `takes ${total} damage${damaged[0]!.festers ? ' that will not heal' : ''}` : due ? `the Stack takes ${due} damage` : '';
    /** What a winner takes: the Physical of the loser, without dice. */
    const dealt = (side: 'att' | 'def') => (side === 'att' ? def : att).physical?.strength;
    let text: string;
    if (att.destroyed && def.destroyed) {
      text = w ? `${names(w)} wins, but takes ${dealt(w)} damage — both are destroyed` : 'A tie on Physical — both are destroyed';
    } else if (att.destroyed || def.destroyed) {
      const [lives, dies] = def.destroyed ? (['att', 'def'] as const) : (['def', 'att'] as const);
      text = w === dies ? `${names(dies)} wins on Physical but is Disoriented, and takes ${dealt(dies)} damage — only it is destroyed`
        : w ? `${names(lives)} destroys ${names(dies)}${cost && ` and ${cost}`}` : `A tie on Physical, but ${names(dies)} is Disoriented — only it is destroyed`;
    } else if (att.disoriented && def.disoriented) text = 'Both are Disoriented — nothing is destroyed';
    else if (w) text = `${names(w)} wins on Physical but is Disoriented — it can’t destroy${cost && `, and ${cost}`}`;
    else text = 'A tie on Physical — nothing is destroyed';
    this.say(text);
    for (const x of damaged) this.damaged(x);
    for (const side of ['att', 'def'] as const) {
      if ((side === 'att' ? att : def).destroyed) {
        const t = this.cols[side].tag;
        t.textContent = 'DESTROYED';
        t.classList.add('show', 'dead');
        this.cols[side].col.classList.add('destroyed');
      }
    }
  }

  /** What the fight cost a side that lives. The result line has already said it. */
  damaged(e: GameEvent): void {
    const side = (['att', 'def'] as const).find((s) => this.sideHas(s, String(e.uid)));
    if (!side) return;
    const t = this.cols[side].tag;
    t.textContent = `−${e.amount}: ${e.physicalAfter} PHYSICAL LEFT`;
    t.classList.add('show', 'hurt');
  }

  private sides: Record<'att' | 'def', Set<string>> = { att: new Set(), def: new Set() };
  setUnits(att: string[], def: string[]): void {
    this.sides = { att: new Set(att), def: new Set(def) };
  }
  private sideHas(side: 'att' | 'def', uid: string): boolean {
    return this.sides[side].has(uid);
  }

  private say(text: string): void {
    this.result.textContent = text;
    this.result.classList.add('show');
    if (!this.tl.instant) this.tl.animate(this.result, [{ transform: 'translate(-50%, 20px)', opacity: 0 }, { transform: 'translate(-50%, 0)', opacity: 1 }], { duration: DUR.std, easing: EASE.outBack });
  }

  async close(hold = 700): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (!this.tl.instant) {
      await this.tl.wait(hold);
      await this.tl.done(this.tl.animate(this.el, [{ opacity: 1 }, { opacity: 0 }], { duration: DUR.std, easing: EASE.inQuad, fill: 'forwards' }));
    }
    this.el.remove();
  }

  /** Remove at once (skip, end of batch with the battle over). */
  dispose(): void {
    this.closed = true;
    this.el.remove();
  }
}
