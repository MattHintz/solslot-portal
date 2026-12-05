export interface ProgressPost {
  id: string; date: string; title: string; detail: string;
  status: 'completed' | 'in-progress' | 'upcoming'; published: boolean;
}
export interface ProgressFeed { collectionId: string; slug: string; revision: number; entries: ProgressPost[]; }
