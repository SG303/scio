"""Set a new password without the old one and sign out every device.

docker compose exec scio python -m app.tools.reset_password

Whoever may run this on the server owns the account. The password is typed and
never shown.
"""

import asyncio
import sys
from getpass import getpass

from app.database import async_session
from app.services import auth


async def main() -> None:
    async with async_session() as db:
        username = await auth.account_name(db)
        if username is None:
            sys.exit("There is no account yet. Create it in Scio under Settings, Account.")
        password = getpass(f"New password for {username}: ")
        if getpass("Repeat it: ") != password:
            sys.exit("The two passwords are not the same. Nothing was changed.")
        try:
            await auth.reset_password(db, password)
        except auth.AuthError as error:
            sys.exit(f"{error.message} Nothing was changed.")
    sys.stdout.write("The password is changed and every device is signed out.\n")


if __name__ == "__main__":
    asyncio.run(main())
