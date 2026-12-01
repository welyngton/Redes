all: principal

principal: msg.o principal.o raw_socket.o
	gcc -lpthread -o principal msg.o principal.o raw_socket.o
	
principal.o: principal.c
	gcc -c principal.c

msg.o: msg.c
	gcc -c msg.c

raw_socket.o: raw_socket.c
	gcc -c raw_socket.c

clear:
	rm *[".o",~] principal
