import type { Command } from '../types.js';
import { interviewCommand } from './interview.js';
import { interviewAdminCommand } from './interviewAdmin.js';

export const commands: readonly Command[] = [interviewCommand, interviewAdminCommand];
