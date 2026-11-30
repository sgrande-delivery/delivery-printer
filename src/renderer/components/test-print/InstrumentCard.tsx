import React from 'react';
import Button from 'renderer/base/Button';
import Icon from 'renderer/base/Icon';
import { cx } from 'renderer/base/cx';
import type { InstrumentCopy, MessageTone, StatusMessage } from './testPrintView';
import styles from './InstrumentCard.module.css';

const TONE_CLASS: Record<MessageTone, string> = {
  muted: styles.messageMuted,
  working: styles.messageWorking,
  ok: styles.messageOk,
  err: styles.messageErr,
};

interface InstrumentCardProps {
  copy: InstrumentCopy;
  label: string;
  message: StatusMessage;
  // O instrumento que o lojista quer ver fica com o botão da ação primária do desenho (44 px, contained);
  // os dois de diagnóstico ficam discretos.
  primary: boolean;
  disabled: boolean;
  // Por que ele não sai nesta máquina, ou null quando sai. Texto, e não um booleano, porque o operador
  // precisa do motivo antes do clique e não depois.
  unavailable: string | null;
  onSend(): void;
}

// Um instrumento da tela de teste: o nome, o que ele prova, de onde vem o papel, o botão e a resposta
// daquele envio. São três porque são três coisas diferentes (spec 109, RN-10).
const InstrumentCard: React.FC<InstrumentCardProps> = ({
  copy,
  label,
  message,
  primary,
  disabled,
  unavailable,
  onSend,
}) => {
  const titleId = `instrument-${copy.id}`;

  return (
    <section className={styles.root} aria-labelledby={titleId}>
      <div className={styles.head}>
        <Icon name={copy.icon} size={20} />
        <span id={titleId} className={styles.name}>
          {copy.name}
        </span>
      </div>
      <p className={styles.proves}>{copy.proves}</p>
      <p className={styles.paper}>{copy.paper}</p>
      {unavailable !== null && <p className={styles.unavailable}>{unavailable}</p>}
      <div className={styles.actions}>
        <Button
          variant={primary ? 'contained' : 'outlined'}
          size={primary ? 44 : 38}
          disabled={disabled || unavailable !== null}
          onClick={onSend}
        >
          {primary && <Icon name="print" size={20} />}
          {label}
        </Button>
        <span
          className={cx(styles.message, TONE_CLASS[message.tone])}
          role={message.tone === 'err' ? 'alert' : 'status'}
        >
          {message.icon && (
            <Icon name={message.icon} size={18} className={message.icon === 'progress_activity' ? 'spin' : undefined} />
          )}
          {message.text}
        </span>
      </div>
    </section>
  );
};

export default InstrumentCard;
