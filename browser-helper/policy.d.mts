import type {Playlist, Song} from '../app/playlist';
export function selected(entry?: {status: string; checked?: boolean}): boolean;
export const protocol: number;
export function sameList(a: Playlist | undefined, b: Pick<Playlist,'source'|'name'|'tracks'>): boolean;
export function sameTrack(a: Song, b: Song, index: number): boolean;
