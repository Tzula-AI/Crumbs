import type { StyleSuggestion } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { LIBRARY_HOME, navigate, placeRoute } from '@/app/route'
import styles from './StyleAsk.module.css'

export const ASK_SLOT = { columns: 2, height: 232 }

export function useDeclineSuggestion() {
  const { forgetSuggestion, bringBackSuggestion } = useAppData()
  const { toast } = useToastStack()
  return (suggestion: StyleSuggestion, how: 'later' | 'never') => {
    void window.crumbs.declineStyle(suggestion.id, how).then(
      () => {
        forgetSuggestion()
        navigate(LIBRARY_HOME)
        toast({
          title: how === 'later' ? 'Crumbs will ask again later' : 'Crumbs won’t suggest this again',
          action: {
            label: 'Undo',
            onClick: () => void window.crumbs.reopenStyle(suggestion.id).then(
              () => bringBackSuggestion(suggestion),
              error => toast({ type: 'error', title: 'Could not bring that back', description: problemText(error) })
            )
          }
        })
      },
      error => toast({ type: 'error', title: 'Could not save your answer', description: problemText(error) })
    )
  }
}

export function StyleAskCard({ suggestion }: { suggestion: StyleSuggestion }) {
  const decline = useDeclineSuggestion()
  return <section className={styles.card} aria-label="Suggested style">
    <div className={styles.mosaic}>
      {suggestion.items.filter(item => item.thumb).slice(0, 4).map(item => <img key={item.id} src={item.thumb} alt={item.title} draggable={false} style={{ backgroundColor: item.colorsByDominance[0] }} />)}
    </div>
    <div className={styles.text}>
      <p>Make a style from pictures like these?</p>
      <div className={styles.actions}>
        <Button variant="secondary" size="sm" onClick={() => navigate(placeRoute('review'))}>Review</Button>
        <Button variant="ghost" size="sm" onClick={() => decline(suggestion, 'later')}>Not now</Button>
      </div>
    </div>
  </section>
}
