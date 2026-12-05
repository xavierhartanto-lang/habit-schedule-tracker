export type GoogleCalendarChoice = {
  id: string;
  name: string;
  color: string | null;
  primary: boolean;
  selected: boolean;
  lifeAreaId: string | null;
};

export type GoogleStatus =
  | { state: "not_configured" | "needs_migration" | "unavailable" | "disconnected" }
  | {
      state: "connected";
      email: string | null;
      /** Granted edit access (calendar.events). */
      canWrite: boolean;
      /** Granted gmail.send. False until they reconnect and allow sending. */
      canSend: boolean;
      lastSyncedAt: string | null;
      lastError: string | null;
      /** Whitespace blocks are copied into Google. Null = needs the 20261209000000 update. */
      mirrorPlans: boolean | null;
      mirrorError: string | null;
      calendars: GoogleCalendarChoice[];
    };
