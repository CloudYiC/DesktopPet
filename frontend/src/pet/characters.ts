import type { AppState, CharacterProfile } from '../types';

// The native snapshot supplies the full portrait. Use the packaged icon only
// in browser previews and as a fallback for an empty character list.
export const builtInCharacter: CharacterProfile = {
  id: 'builtin-girl',
  name: '粉色依依',
  imageUrl: '/assets/app-icon.png',
  layout: 'single',
  builtIn: true,
};

export function resolveCharacters(state: Pick<AppState, 'characters' | 'activeCharacterId'>) {
  // Older hosts may include both built-ins and remember the retired one.
  const profiles = state.characters?.length ? state.characters : [builtInCharacter];
  const yiyi = profiles.find((profile) => profile.builtIn && profile.id === 'builtin-girl');
  const characters = yiyi ? [yiyi, ...profiles.filter((profile) => !profile.builtIn)] : profiles;
  const activeCharacter = characters.find((profile) => profile.id === state.activeCharacterId) ?? characters[0];
  return { characters, activeCharacter };
}
