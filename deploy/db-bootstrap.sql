\getenv app_password TODO_DB_PASSWORD

CREATE ROLE todo_app LOGIN PASSWORD :'app_password';
ALTER DATABASE todo OWNER TO todo_app;
