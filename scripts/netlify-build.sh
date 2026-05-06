#!/usr/bin/env bash
set -euo pipefail

echo "==> Node $(node --version)  Python $(python --version)"

python -m pip install --upgrade pip
python -m pip install \
  "jupyterlab>=4.4.0" \
  "jupyterlite-core>=0.7.0" \
  "jupyterlite-pyodide-kernel>=0.7.0" \
  "jupyterlab-day>=0.2.0" \
  "jupyterlab-night>=0.5.2" \
  "ipywidgets>=8.1.7"

# Builds the JS labextension via hatch-jupyter-builder + jlpm, then installs.
python -m pip install .

cd demo
jupyter lite build --output-dir dist
