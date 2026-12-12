import type {Playlist, Song} from '../app/playlist';
type Entry={status:string;checked?:boolean;risk?:string;kind?:string;userReviewed?:boolean};
export function needsReview(entry?: Entry): boolean;
export function selected(entry?: Entry,selectionMode?: 'strict'|'relaxed'): boolean;
export const protocol: number;
export function sameList(a: Playlist | undefined, b: Pick<Playlist,'source'|'name'|'tracks'>): boolean;
export function sameTrack(a: Song, b: Song, index: number): boolean;
