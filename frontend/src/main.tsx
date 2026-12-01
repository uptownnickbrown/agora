import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

const root = ReactDOM.createRoot(document.getElementById("root")!);

// /?lab opens the fixture-driven gallery: no login, no API.
if (new URLSearchParams(location.search).has("lab")) {
  import("./game/lab/Lab").then(({ Lab }) => {
    root.render(<React.StrictMode><Lab /></React.StrictMode>);
  });
} else {
  root.render(<React.StrictMode><App /></React.StrictMode>);
}
