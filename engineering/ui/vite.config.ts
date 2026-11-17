// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ root: __dirname, plugins: [react()], build: { outDir: "dist", emptyOutDir: true, assetsDir: "assets" }, base: "/" });
