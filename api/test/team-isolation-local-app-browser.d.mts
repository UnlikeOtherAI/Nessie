export function exerciseOriginalTeamPicker(input: {
  output: string; adminUrl: string; projectA: string; projectB: string;
  historyA: string; historyB: string;
  session: { token: string; cookie: string; slot: string };
}): Promise<void>
