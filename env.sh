#!/bin/sh

# Copyright (C) 2026 Yukthi Systems Private Limited
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License version 3
# as published by the Free Software Foundation.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# version 3 along with this program. If not, see
# <https://www.gnu.org/licenses/>.


# Line below ensures we can write to the directory
cd /app

# Recreate the config file
rm -rf ./dist/env-config.js
touch ./dist/env-config.js

# Add assignment
echo "window._env_ = {" >> ./dist/env-config.js

# Read specific variables. Add any others you need here.
# We use default values (:-"") to prevent errors if missing.
echo "  VITE_API_URL: \"${VITE_API_URL:-https://webmail-api.test.yukthi.net}\"," >> ./dist/env-config.js
echo "  VITE_DNS_API_KEY: \"${VITE_DNS_API_KEY}\"," >> ./dist/env-config.js
echo "  VITE_APP_VERSION: \"${VITE_APP_VERSION}\"," >> ./dist/env-config.js
echo "  VITE_RECAPTCHA_KEY: \"${VITE_RECAPTCHA_KEY}\"," >> ./dist/env-config.js
echo "  VITE_DNS_API_URL: \"${VITE_DNS_API_URL}\"," >> ./dist/env-config.js
echo "  VITE_PASSWORD_RESET_URL: \"${VITE_PASSWORD_RESET_URL}\"," >> ./dist/env-config.js
# Single sign-on service and the app id registered in it
echo "  VITE_SSO_URL: \"${VITE_SSO_URL:-https://sso.test.yukthi.net}\"," >> ./dist/env-config.js
echo "  VITE_SSO_API_URL: \"${VITE_SSO_API_URL}\"," >> ./dist/env-config.js
echo "  VITE_SSO_APP_ID: \"${VITE_SSO_APP_ID:-webmail}\"," >> ./dist/env-config.js
# Calendar app linked from the left menu
echo "  VITE_CALENDAR_URL: \"${VITE_CALENDAR_URL}\"," >> ./dist/env-config.js
# Video meetings app linked from the left menu
echo "  VITE_MEET_URL: \"${VITE_MEET_URL}\"," >> ./dist/env-config.js
# Chat and Files apps linked from the left menu
echo "  VITE_CHAT_URL: \"${VITE_CHAT_URL}\"," >> ./dist/env-config.js
echo "  VITE_FILES_URL: \"${VITE_FILES_URL}\"," >> ./dist/env-config.js
# Build id, used by the UI to detect an old cached build
echo "  VITE_BUILD_ID: \"$(cat ./dist/build-id 2>/dev/null)\"," >> ./dist/env-config.js

echo "}" >> ./dist/env-config.js

# Execute the passed command (starts the server)
exec "$@"