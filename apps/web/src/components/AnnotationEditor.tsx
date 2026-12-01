import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { ANNOTATION_KINDS, type Annotation, type AnnotationKind } from "@pointking/annotate";
import { KIND_COLOR_VAR, cx } from "@pointking/ui";
import { cancelEditor, deleteAnnotation, submitEditor } from "../actions";
import { editorState } from "../editorState";
import { useApp, useT } from "../store";

interface Props {
  annotation: Annotation;
  isNew: boolean;
}

export function AnnotationEditor({ annotation, isNew }: Props) {
  const t = useT();
  const extractedText = useApp((state) => (isNew ? state.draftExtractedText : null));
  const [kind, setKind] = useState<AnnotationKind>(annotation.kind);
  const [text, setText] = useState(annotation.text);
  const [from, setFrom] = useState(annotation.edit?.from ?? "");
  const [to, setTo] = useState(annotation.edit?.to ?? "");
  const [images, setImages] = useState<string[]>(annotation.images);
  const [flashing, setFlashing] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const fromTouchedRef = useRef(false);

  const baseFrom = annotation.edit?.from ?? (isNew ? (extractedText ?? "") : "");
  const dirty =
    kind !== annotation.kind ||
    text !== annotation.text ||
    (kind === "edit" && from !== baseFrom) ||
    to !== (annotation.edit?.to ?? "") ||
    images.length !== annotation.images.length;

  useEffect(() => {
    editorState.dirty = dirty;
  }, [dirty]);

  useEffect(() => {
    editorState.flash = () => {
      setFlashing(true);
      window.setTimeout(() => setFlashing(false), 600);
    };
    return () => {
      editorState.dirty = false;
      editorState.flash = null;
    };
  }, []);

  useEffect(() => {
    if (isNew && extractedText && !fromTouchedRef.current && !from) {
      setFrom(extractedText);
    }
  }, [extractedText, isNew, from]);

  useEffect(() => {
    const target = kind === "edit" ? (from || extractedText ? toRef.current : fromRef.current) : textRef.current;
    target?.focus({ preventScroll: true });
    // Focus only when the kind changes, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const submit = () => submitEditor({ kind, text, images, ...(kind === "edit" ? { edit: { from, to } } : {}) });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditor();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.target === fromRef.current) {
      toRef.current?.focus();
      return;
    }
    submit();
  };

  const onPaste = (event: React.ClipboardEvent) => {
    const files = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    for (const file of files) {
      const reader = new FileReader();
      reader.onload = () => setImages((current) => [...current, String(reader.result)]);
      reader.readAsDataURL(file);
    }
  };

  const placeholder =
    kind === "edit" ? t("editNote") : kind === "delete" ? t("deletePlaceholder") : t("suggestPlaceholder");

  return (
    <div
      className={cx("editor", flashing && "is-flashing")}
      style={{ ["--c" as string]: KIND_COLOR_VAR[kind] } as CSSProperties}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
    >
      <div className="kind-tabs" role="radiogroup">
        {ANNOTATION_KINDS.map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={item === kind}
            className={cx("kind-tab", item === kind && "is-on")}
            style={{ ["--c" as string]: KIND_COLOR_VAR[item] } as CSSProperties}
            onClick={() => setKind(item)}
          >
            <i />
            {t(`kind.${item}`)}
          </button>
        ))}
      </div>

      <p className="kind-hint">{t(`kindHint.${kind}`)}</p>

      {isNew && kind !== "edit" && extractedText && (
        <button
          type="button"
          className="extracted-pill"
          title={extractedText}
          onClick={() => {
            if (!fromTouchedRef.current && !from) setFrom(extractedText);
            setKind("edit");
          }}
        >
          <span>{t("extractedPreview", { text: extractedText })}</span>
          <b>{t("extractedUseEdit")}</b>
        </button>
      )}

      {kind === "edit" && (
        <div className="edit-row">
          <input
            ref={fromRef}
            value={from}
            placeholder={t("editFrom")}
            onChange={(event) => {
              fromTouchedRef.current = true;
              setFrom(event.target.value);
            }}
          />
          <span aria-hidden="true">→</span>
          <input ref={toRef} className="is-new" value={to} placeholder={t("editTo")} onChange={(event) => setTo(event.target.value)} />
        </div>
      )}

      <textarea
        ref={textRef}
        rows={kind === "suggest" ? 3 : 2}
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
      />

      {images.length > 0 && (
        <div className="ref-images">
          {images.map((src, index) => (
            <span key={`${index}-${src.length}`} className="ref-image">
              <img src={src} alt="" />
              <button
                type="button"
                aria-label={t("removeImage")}
                onClick={() => setImages((current) => current.filter((_, position) => position !== index))}
              >
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="editor-foot">
        <small className="key-hints">
          <kbd>↵</kbd> {t("keySubmit")}
          <kbd>Esc</kbd> {t("keyCancel")}
        </small>
        {!isNew && (
          <button type="button" className="icon-btn danger" title={t("deleteAnnotation")} aria-label={t("deleteAnnotation")} onClick={() => deleteAnnotation(annotation.id)}>
            <Trash2 size={14} />
          </button>
        )}
        <button type="button" className="btn ghost" onClick={cancelEditor}>
          {t("cancel")}
        </button>
        <button type="button" className="btn primary" onClick={submit}>
          {t("submit")}
        </button>
      </div>
    </div>
  );
}
