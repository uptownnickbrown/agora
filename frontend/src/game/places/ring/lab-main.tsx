import React from "react";
import ReactDOM from "react-dom/client";
import { RingLabPage, RingLabSection } from "./RingLab";
import "../../../styles/base.css";

const gallery = new URLSearchParams(location.search).has("gallery");
ReactDOM.createRoot(document.getElementById("root")!).render(gallery ? <div className="a2" style={{ padding: 16 }}><RingLabSection /></div> : <RingLabPage />);
