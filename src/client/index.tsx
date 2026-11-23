/**
 * V0 pilot client entry — verifies CJS wrapper + React externals only.
 * No slot registration, no visible UI (that is V3). Factory must be side-effect free.
 */
import * as React from 'react'
import { createPortal } from 'react-dom'

interface ClientModule {
  inject: string[]
  apply: (ctx: unknown) => void
}

function factory(_require: (id: string) => unknown): ClientModule {
  void React // prove external require("react") survives bundling
  void createPortal // prove external require("react-dom") survives bundling
  return {
    inject: ['slots'],
    apply(_ctx: unknown): void {
      // V0: no slots registered. V3 adds settings.section / capsule / model.label.
    },
  }
}

export default factory
