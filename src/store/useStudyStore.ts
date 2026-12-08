import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { buildDeckQueue } from '../srs/queue'
import { applySm2Rating } from '../srs/scheduler'
import type { CardRating, Deck, DeckProgress, StudyDirection, StudySession } from '../types'

type PersistedState = {
  version: number
  dailyNewLimit: number
  shuffleSessions: boolean
  studyDirection: StudyDirection
  pinnedDeckIds: string[]
  archivedDeckIds: string[]
  progressByDeck: Record<string, DeckProgress>
}

type StudyStore = PersistedState & {
  session: StudySession | null
  setDailyNewLimit: (value: number) => void
  setShuffleSessions: (value: boolean) => void
  setStudyDirection: (value: StudyDirection) => void
  toggleDeckPinned: (deckId: string) => void
  setDeckArchived: (deckId: string, archived: boolean) => void
  startSession: (deck: Deck) => void
  rateCard: (deck: Deck, cardId: string, rating: CardRating) => void
  endSession: () => void
  resetDeckProgress: (deckId: string) => void
}

const STORAGE_KEY = 'thai-srs-v1'

const defaultStats = () => ({
  again: 0,
  hard: 0,
  good: 0,
  easy: 0,
  reviewed: 0,
})

export const useStudyStore = create<StudyStore>()(
  persist(
    (set, get) => ({
      version: 4,
      dailyNewLimit: 12,
      shuffleSessions: true,
      studyDirection: 'thaiToEnglish',
      pinnedDeckIds: [],
      archivedDeckIds: [],
      progressByDeck: {},
      session: null,
      setDailyNewLimit: (value) => {
        const safe = Number.isNaN(value) ? 12 : Math.min(50, Math.max(1, value))
        set({ dailyNewLimit: safe })
      },
      setShuffleSessions: (value) => {
        set({ shuffleSessions: value })
      },
      setStudyDirection: (value) => {
        set({ studyDirection: value })
      },
      toggleDeckPinned: (deckId) => {
        set((state) => {
          const isPinned = state.pinnedDeckIds.includes(deckId)
          return {
            pinnedDeckIds: isPinned
              ? state.pinnedDeckIds.filter((id) => id !== deckId)
              : [...state.pinnedDeckIds, deckId],
          }
        })
      },
      setDeckArchived: (deckId, archived) => {
        set((state) => {
          if (state.archivedDeckIds.includes(deckId) === archived) {
            return state
          }
          return {
            archivedDeckIds: archived
              ? [...state.archivedDeckIds, deckId]
              : state.archivedDeckIds.filter((id) => id !== deckId),
          }
        })
      },
      startSession: (deck) => {
        if (get().archivedDeckIds.includes(deck.id)) {
          return
        }
        const shuffle = get().shuffleSessions
        const studyDirection = get().studyDirection
        const queue = buildDeckQueue(
          deck,
          get().progressByDeck[deck.id],
          get().dailyNewLimit,
          shuffle,
        )
        set({
          session: {
            deckId: deck.id,
            queue,
            shuffle,
            studyDirection,
            reviewedCardIds: [],
            stats: defaultStats(),
          },
        })
      },
      rateCard: (deck, cardId, rating) => {
        const state = get()
        const deckProgress = state.progressByDeck[deck.id] ?? {}
        const nextProgress = applySm2Rating(deckProgress[cardId], rating)
        const nextDeckProgress: DeckProgress = {
          ...deckProgress,
          [cardId]: nextProgress,
        }
        const session = state.session
        if (!session) {
          set({
            progressByDeck: {
              ...state.progressByDeck,
              [deck.id]: nextDeckProgress,
            },
          })
          return
        }

        const currentIndex = session.queue.indexOf(cardId)
        const remaining =
          currentIndex === -1
            ? session.queue
            : [
                ...session.queue.slice(0, currentIndex),
                ...session.queue.slice(currentIndex + 1),
              ]
        const shouldRequeue =
          nextProgress.state === 'learning' || nextProgress.state === 'relearning'
        const nextQueue = shouldRequeue ? [...remaining, cardId] : remaining
        set({
          progressByDeck: {
            ...state.progressByDeck,
            [deck.id]: nextDeckProgress,
          },
          session: {
            ...session,
            queue: nextQueue,
            reviewedCardIds: [...session.reviewedCardIds, cardId],
            stats: {
              ...session.stats,
              reviewed: session.stats.reviewed + 1,
              [rating]: session.stats[rating] + 1,
            },
          },
        })
      },
      endSession: () => set({ session: null }),
      resetDeckProgress: (deckId) => {
        const progressByDeck = { ...get().progressByDeck }
        delete progressByDeck[deckId]
        const session = get().session
        set({
          progressByDeck,
          session: session?.deckId === deckId ? null : session,
        })
      },
    }),
    {
      name: STORAGE_KEY,
      partialize: (state) => ({
        version: state.version,
        dailyNewLimit: state.dailyNewLimit,
        shuffleSessions: state.shuffleSessions,
        studyDirection: state.studyDirection,
        pinnedDeckIds: state.pinnedDeckIds,
        archivedDeckIds: state.archivedDeckIds,
        progressByDeck: state.progressByDeck,
      }),
      merge: (persisted, current) => {
        const persistedState = persisted as Partial<PersistedState> | undefined

        return {
          ...current,
          ...persistedState,
          version: current.version,
          pinnedDeckIds: Array.isArray(persistedState?.pinnedDeckIds)
            ? persistedState.pinnedDeckIds
            : current.pinnedDeckIds,
          archivedDeckIds: Array.isArray(persistedState?.archivedDeckIds)
            ? persistedState.archivedDeckIds
            : current.archivedDeckIds,
        }
      },
    },
  ),
)
