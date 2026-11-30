import { FileUp, History, ImagePlus, LayoutTemplate, MapPin, Upload } from "lucide-react";
import { pasteFromClipboardButton } from "../actions";
import { useT } from "../store";
import { useFilePicker } from "./Rail";

export function EmptyState() {
  const t = useT();
  const picker = useFilePicker("empty-file-picker");
  const steps = [
    { icon: <Upload size={18} />, label: t("emptyStep1") },
    { icon: <MapPin size={18} />, label: t("emptyStep2") },
    { icon: <History size={18} />, label: t("emptyStep3") },
  ];
  return (
    <div className="empty" onPointerDown={(event) => event.stopPropagation()}>
      <div className="empty-card">
        <img src="./favicon.svg" alt="" className="empty-mark" />
        <h1>{t("dropTitle")}</h1>
        <p>{t("dropHint")}</p>
        <ol className="empty-steps">
          {steps.map((step, index) => (
            <li key={index}>
              <span className="empty-step-icon">{step.icon}</span>
              <span>{step.label}</span>
            </li>
          ))}
        </ol>
        <div className="empty-actions">
          <button type="button" className="btn primary lg" onClick={picker.open}>
            <FileUp size={16} />
            {t("openFile")}
          </button>
          <button type="button" className="btn lg" onClick={() => void pasteFromClipboardButton()}>
            <ImagePlus size={16} />
            {t("pasteImage")}
          </button>
        </div>
        {picker.input}
      </div>
    </div>
  );
}

/** A board with no pages yet: images dropped, chosen or pasted become its pages. */
export function BoardEmpty() {
  const t = useT();
  const picker = useFilePicker("board-file-picker", { accept: "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp", appendToCurrent: true });
  return (
    <div className="empty" onPointerDown={(event) => event.stopPropagation()}>
      <div className="empty-card board">
        <span className="empty-step-icon big">
          <LayoutTemplate size={24} />
        </span>
        <h1>{t("boardEmptyTitle")}</h1>
        <p>{t("boardEmptyHint")}</p>
        <div className="empty-actions">
          <button type="button" className="btn primary lg" onClick={picker.open}>
            <ImagePlus size={16} />
            {t("chooseImages")}
          </button>
          <button type="button" className="btn lg" onClick={() => void pasteFromClipboardButton()}>
            {t("pasteImage")}
          </button>
        </div>
        {picker.input}
      </div>
    </div>
  );
}
