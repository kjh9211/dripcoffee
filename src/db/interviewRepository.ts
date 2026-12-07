import type Database from 'better-sqlite3';

/** 디스코드 모달은 입력 필드를 최대 5개까지만 가질 수 있어요. */
export const MAX_QUESTIONS = 5;
/** 모달 TextInput 라벨 최대 길이예요. */
export const MAX_QUESTION_LENGTH = 45;

export type ApplicationStatus = 'pending' | 'approved' | 'rejected';

export interface GuildSettings {
  guildId: string;
  reviewChannelId: string | null;
  approveRoleId: string | null;
}

export interface Question {
  id: number;
  position: number;
  text: string;
}

export interface Answer {
  question: string;
  answer: string;
}

export interface Application {
  id: number;
  guildId: string;
  userId: string;
  status: ApplicationStatus;
  answers: Answer[];
  reviewerId: string | null;
  reason: string | null;
  createdAt: number;
  reviewedAt: number | null;
}

interface SettingsRow {
  guild_id: string;
  review_channel_id: string | null;
  approve_role_id: string | null;
}

interface ApplicationRow {
  id: number;
  guild_id: string;
  user_id: string;
  status: ApplicationStatus;
  answers_json: string;
  reviewer_id: string | null;
  reason: string | null;
  created_at: number;
  reviewed_at: number | null;
}

export type AddQuestionResult = { ok: true; position: number } | { ok: false; reason: 'limit' };

function toApplication(row: ApplicationRow): Application {
  let answers: Answer[] = [];
  try {
    const parsed: unknown = JSON.parse(row.answers_json);
    if (Array.isArray(parsed)) answers = parsed as Answer[];
  } catch {
    // 손상된 데이터는 빈 답변으로 취급해요.
  }
  return {
    id: row.id,
    guildId: row.guild_id,
    userId: row.user_id,
    status: row.status,
    answers,
    reviewerId: row.reviewer_id,
    reason: row.reason,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

export class InterviewRepository {
  private readonly stmts;
  private readonly addQuestionTx;
  private readonly removeQuestionTx;

  constructor(private readonly db: Database.Database) {
    this.stmts = {
      getSettings: db.prepare<[string], SettingsRow>(
        'SELECT guild_id, review_channel_id, approve_role_id FROM guild_settings WHERE guild_id = ?',
      ),
      upsertReviewChannel: db.prepare<[string, string]>(
        `INSERT INTO guild_settings (guild_id, review_channel_id) VALUES (?, ?)
         ON CONFLICT (guild_id) DO UPDATE SET review_channel_id = excluded.review_channel_id`,
      ),
      upsertApproveRole: db.prepare<[string, string]>(
        `INSERT INTO guild_settings (guild_id, approve_role_id) VALUES (?, ?)
         ON CONFLICT (guild_id) DO UPDATE SET approve_role_id = excluded.approve_role_id`,
      ),
      listQuestions: db.prepare<[string], Question>(
        'SELECT id, position, text FROM questions WHERE guild_id = ? ORDER BY position',
      ),
      countQuestions: db.prepare<[string], { count: number }>(
        'SELECT COUNT(*) AS count FROM questions WHERE guild_id = ?',
      ),
      insertQuestion: db.prepare<[string, number, string]>(
        'INSERT INTO questions (guild_id, position, text) VALUES (?, ?, ?)',
      ),
      deleteQuestionAt: db.prepare<[string, number]>(
        'DELETE FROM questions WHERE guild_id = ? AND position = ?',
      ),
      shiftQuestionsAfter: db.prepare<[string, number]>(
        'UPDATE questions SET position = position - 1 WHERE guild_id = ? AND position > ?',
      ),
      insertApplication: db.prepare<[string, string, string, number]>(
        `INSERT INTO applications (guild_id, user_id, status, answers_json, created_at)
         VALUES (?, ?, 'pending', ?, ?)`,
      ),
      deleteApplication: db.prepare<[number]>('DELETE FROM applications WHERE id = ?'),
      getApplication: db.prepare<[number], ApplicationRow>('SELECT * FROM applications WHERE id = ?'),
      getPendingApplication: db.prepare<[string, string], ApplicationRow>(
        `SELECT * FROM applications WHERE guild_id = ? AND user_id = ? AND status = 'pending'`,
      ),
      resolveApplication: db.prepare<[ApplicationStatus, string, string | null, number, number, string]>(
        `UPDATE applications SET status = ?, reviewer_id = ?, reason = ?, reviewed_at = ?
         WHERE id = ? AND guild_id = ? AND status = 'pending'`,
      ),
      closeAsFailed: db.prepare<[string, number]>(
        `UPDATE applications SET status = 'rejected', reason = ? WHERE id = ? AND status = 'approved'`,
      ),
      revertToPending: db.prepare<[number, ApplicationStatus]>(
        `UPDATE applications SET status = 'pending', reviewer_id = NULL, reason = NULL, reviewed_at = NULL
         WHERE id = ? AND status = ?`,
      ),
    };

    this.addQuestionTx = db.transaction((guildId: string, text: string): AddQuestionResult => {
      const { count } = this.stmts.countQuestions.get(guildId) ?? { count: 0 };
      if (count >= MAX_QUESTIONS) return { ok: false, reason: 'limit' };
      const position = count + 1;
      this.stmts.insertQuestion.run(guildId, position, text);
      return { ok: true, position };
    });

    this.removeQuestionTx = db.transaction((guildId: string, position: number): boolean => {
      const { changes } = this.stmts.deleteQuestionAt.run(guildId, position);
      if (changes === 0) return false;
      this.stmts.shiftQuestionsAfter.run(guildId, position);
      return true;
    });
  }

  getSettings(guildId: string): GuildSettings {
    const row = this.stmts.getSettings.get(guildId);
    return {
      guildId,
      reviewChannelId: row?.review_channel_id ?? null,
      approveRoleId: row?.approve_role_id ?? null,
    };
  }

  setReviewChannel(guildId: string, channelId: string): void {
    this.stmts.upsertReviewChannel.run(guildId, channelId);
  }

  setApproveRole(guildId: string, roleId: string): void {
    this.stmts.upsertApproveRole.run(guildId, roleId);
  }

  listQuestions(guildId: string): Question[] {
    return this.stmts.listQuestions.all(guildId);
  }

  addQuestion(guildId: string, text: string): AddQuestionResult {
    return this.addQuestionTx.immediate(guildId, text);
  }

  /** position은 1부터 시작해요. 삭제 후 뒤 질문들의 번호를 당겨요. */
  removeQuestion(guildId: string, position: number): boolean {
    return this.removeQuestionTx.immediate(guildId, position);
  }

  /** 이미 대기 중인 지원서가 있으면 null을 반환해요. */
  createApplication(guildId: string, userId: string, answers: Answer[]): number | null {
    try {
      const result = this.stmts.insertApplication.run(guildId, userId, JSON.stringify(answers), Date.now());
      return Number(result.lastInsertRowid);
    } catch (error) {
      if (isUniqueConstraintError(error)) return null;
      throw error;
    }
  }

  /** 지원서를 심사 채널에 올리지 못했을 때 되돌리기 위해 사용해요. */
  deleteApplication(id: number): void {
    this.stmts.deleteApplication.run(id);
  }

  getApplication(id: number): Application | null {
    const row = this.stmts.getApplication.get(id);
    return row ? toApplication(row) : null;
  }

  getPendingApplication(guildId: string, userId: string): Application | null {
    const row = this.stmts.getPendingApplication.get(guildId, userId);
    return row ? toApplication(row) : null;
  }

  /**
   * 대기 중인 지원서를 승인/거절 상태로 바꿔요.
   * 다른 운영진이 먼저 처리했으면 false를 반환해요(동시 처리 방지).
   */
  resolveApplication(
    id: number,
    guildId: string,
    status: Exclude<ApplicationStatus, 'pending'>,
    reviewerId: string,
    reason: string | null,
  ): boolean {
    const { changes } = this.stmts.resolveApplication.run(status, reviewerId, reason, Date.now(), id, guildId);
    return changes === 1;
  }

  /**
   * 후속 처리(역할 부여 등)가 실패했을 때 대기 상태로 되돌려요.
   * 그 사이 같은 사용자의 새 대기 지원서가 생겨 되돌릴 수 없으면,
   * 'approved'로 남지 않도록 거절(처리 실패) 상태로 닫고 false를 반환해요.
   */
  revertToPending(id: number, fromStatus: Exclude<ApplicationStatus, 'pending'>): boolean {
    try {
      this.stmts.revertToPending.run(id, fromStatus);
      return true;
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      this.stmts.closeAsFailed.run('처리 실패로 자동 종료 (새 지원서 존재)', id);
      return false;
    }
  }
}
