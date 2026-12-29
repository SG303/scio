"""Set a new random password and sign out every device.

docker compose exec scio python -m app.tools.reset_password
"""

import asyncio
import sys

from app.database import async_session
from app.services import auth


async def main() -> None:
    async with async_session() as db:
        result = await auth.reset_password(db)
    if result is None:
        sys.exit("There is no account yet. Create it in Scio under Settings, Account.")
    username, password = result
    # The only place that shows a password: the terminal of whoever runs this
    sys.stdout.write(
        f"User name:    {username}\nNew password: {password}\n"
        "Every device is signed out. Change the password after signing in.\n"
    )


if __name__ == "__main__":
    asyncio.run(main())
