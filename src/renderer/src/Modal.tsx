import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
export function Modal({ children }: { children: ReactNode }) { return createPortal(children, document.querySelector('.app-shell') || document.body); }
