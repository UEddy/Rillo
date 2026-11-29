import { render } from "preact";
import "./styles.css";
import { App } from "./app";

// straight into <body>: the page is header, main and footer, nothing around them
render(<App />, document.body);
