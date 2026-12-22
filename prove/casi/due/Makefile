# Un programma di due file col suo Makefile.

CC      = gcc
CFLAGS  = -std=c11 -pedantic -Wall -Wextra -g -O0
TARGET  = due

all: $(TARGET)

$(TARGET): main.c utils.c utils.h
	$(CC) $(CFLAGS) -o $(TARGET) main.c utils.c

clean:
	rm -f $(TARGET) $(TARGET).exe

.PHONY: all clean
