"""Bounce: a circle that turns at the edges."""
import funground as f

x = 60
speed = 7
size = 40


def setup():
    f.size(640, 400)


def draw():
    global x, speed
    f.background("white")
    f.fill("tomato")
    f.circle(x, f.height / 2, size)
    x += speed
    if x > f.width - size:
        speed = -speed
    elif x < size:
        speed = -speed
    else:
        f.fill("navy")


f.run()
