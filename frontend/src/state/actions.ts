// What the page provides to components that act on the whole surface.
export const actions = {
  openSession: (_session: string | null) => {},
  submit: async (_plan?: { action: 'approve' | 'reject'; toolUseId: string; item: string; key: string }) => {},
};
