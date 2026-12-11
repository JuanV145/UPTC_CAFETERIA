import { createContext, useContext } from 'react';
import type { Shots, Vessels } from './vessels';

// el preloader se ve una vez por pestaña; después (o al volver del login) la portada entra sin él
const INTRO_KEY = 'uptc-intro-visto';
export function introSeen() { try { return sessionStorage.getItem(INTRO_KEY) === '1'; } catch { return false; } }
export function markIntroSeen() { try { sessionStorage.setItem(INTRO_KEY, '1'); } catch { /* almacenamiento bloqueado */ } }

export interface Experience {
  finePointer: boolean;
  /** modelos 3D y sus imágenes; null mientras se preparan */
  vessels: Vessels | null;
  shots: Shots | null;
}

export const ExperienceContext = createContext<Experience>({ finePointer: true, vessels: null, shots: null });
export const useExperience = () => useContext(ExperienceContext);
