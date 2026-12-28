import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import styles from './Tutorial.module.css'

interface StepProps {
  title: string
  children: ReactNode
  actions: ReactNode
  stage: ReactNode
  stageLabel: string
}

export function Step({ title, children, actions, stage, stageLabel }: StepProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])

  return <div className={styles.body}>
    <div className={styles.words}>
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {children}
      <div className={styles.actions}>{actions}</div>
    </div>
    <section className={styles.stage} aria-label={stageLabel}>{stage}</section>
  </div>
}
