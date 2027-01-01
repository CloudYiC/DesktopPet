import { dataLessons } from './data';
import { networkLessons } from './network';
import { systemLessons } from './system';

export interface LinuxLesson {
  summary: string;
  topics: {
    title: string;
    requirement: string;
    steps: { title: string; command: string; hint: string }[];
    note?: string;
  }[];
}

// Both views use the same static lessons, never the workspace input or device state.
export const linuxLessons: Record<string, LinuxLesson> = {
  ...dataLessons,
  ...networkLessons,
  ...systemLessons,
};
