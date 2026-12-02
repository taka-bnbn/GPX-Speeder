#!/bin/bash -xv
# SPDX-FileCopyrightText: 2026 Takaya Mizumaki
# SPDX-License-Identifier: BSD-3-Clause

set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
npm test
npm run build
