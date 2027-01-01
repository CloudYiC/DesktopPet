import { dataLessons } from './data';
import { networkLessons } from './network';
import { systemLessons } from './system';

export interface Topic {
  title: string;
  requirement: string;
  steps: { title: string; command: string; hint: string }[];
  note?: string;
}

export interface CExample extends Topic {
  filename: string;
  source: string;
}

export interface LinuxLesson {
  summary: string;
  topics: (Topic & { exampleFile?: string })[];
  cExamples?: CExample[];
}

export function compileStep({ filename }: CExample) {
  const program = filename.slice(0, -2);
  return {
    title: '编译 ' + filename,
    command: `cc -std=c11 -Wall -Wextra -O2 ${filename} -o ${program}`,
    hint: `在 Linux 上将源文件放入空目录，进入该目录再编译。成功后会生成 ${program}。如果找不到 cc，请先确认已准备好 GCC 或 Clang 和 C 开发头文件。`,
  };
}

// Both views use the same static lessons, never the workspace input or device state.
export const linuxLessons: Record<string, LinuxLesson> = {
  ...dataLessons,
  ...networkLessons,
  ...systemLessons,
};
