/**
 * The QR card for the console's sign-in section (v1.24.32: lifted out of `cloud.tsx`, which hit
 * the 500-line budget; it is also the only part of that panel that renders an image).
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import React from 'react'
import { pick, type QrSession, type Text } from './cloud-parts.js'

export interface QrCardProps {
  text: Text
  qr: QrSession | null
  onCancel: () => void
}

/**
 * Renders the `data:` URL the server painted, so nothing here fetches anything; the paste box in
 * the panel stays as the fallback for a machine where a browser cannot be driven at all.
 */
export function QrCard(props: QrCardProps): React.ReactElement | null {
  const text = props.text
  const qr = props.qr
  if (!qr) return null
  if (qr.phase === 'pending' && qr.qr) {
    return React.createElement(
      'div',
      { className: 'dcm-qr', 'data-dsh-ui': 'marvis-qr' },
      React.createElement('img', {
        key: 'img',
        className: 'dcm-qr-img',
        'data-dsh-ui': 'marvis-qr-img',
        src: qr.qr,
        alt: pick(text, 'cloudQrAlt'),
        width: 220,
        height: 220,
      }),
      React.createElement('p', { key: 'hint', className: 'dcm-muted' }, pick(text, 'cloudQrHint')),
      React.createElement(
        'button',
        { key: 'cancel', type: 'button', 'data-dsh-ui': 'marvis-qr-cancel', onClick: props.onCancel },
        pick(text, 'cloudQrCancel'),
      ),
    )
  }
  if (qr.phase === 'scanned') {
    return React.createElement(
      'p',
      { 'data-dsh-ui': 'marvis-qr-scanned', className: 'dcm-muted' },
      pick(text, 'cloudQrScanned'),
    )
  }
  if (qr.phase === 'failed' || qr.phase === 'expired') {
    return React.createElement(
      'p',
      { 'data-dsh-ui': 'marvis-qr-failed', className: 'dcm-muted' },
      `${pick(text, qr.phase === 'expired' ? 'cloudQrExpired' : 'cloudQrFailed')}${qr.reason ? ` (${qr.reason})` : ''}`,
    )
  }
  return null
}
