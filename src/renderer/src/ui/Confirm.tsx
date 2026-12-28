import { Button } from '@/components/arc/button/button'
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog'
import styles from './Confirm.module.css'

interface ConfirmProps {
  open: boolean
  title: string
  warning: string
  action: string
  onConfirm(): void
  onClose(): void
}

export function Confirm({ open, title, warning, action, onConfirm, onClose }: ConfirmProps) {
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose() }}>
    <DialogContent title={title} description={warning} className={styles.confirm} data-glass="">
      <div className={styles.actions}>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="danger" onClick={() => { onClose(); onConfirm() }}>{action}</Button>
      </div>
    </DialogContent>
  </Dialog>
}
