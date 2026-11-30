import { FileUp, History, ImagePlus, MapPin, Upload } from "lucide-react";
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
